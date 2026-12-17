import type {
  AudioPlayer,
  GenerationStore,
  ProjectRepository,
  ReadingStateRepository,
  SettingsRepository } from '@/domain/ports';
import {
  clampRatio,
  chapterProgressRatio,
  intraSegmentChars,
  segmentIndexAtOffset,
} from '@/domain/listening';
import { errError, errorMessage, errorText, ok, type Result } from '@/domain/result';
import type { GenerationJobRecord } from '@/domain/types';
import type { GenerationService } from '@/services/generation';


export type SleepTimerMode = 'minutes' | 'chapter' | 'segment';

export interface PlaybackState {
  projectId: string | null;
  chapterId: string | null;
  status: 'idle' | 'waiting' | 'playing' | 'paused' | 'done';
  /** 当前段（0 起，对应段队列） */
  segmentIndex: number;
  segmentCount: number;
  /** 当前段在全文中的起始字符偏移（正文高亮映射） */
  segmentStartOffset: number | null;
  /** 当前段内已播毫秒（进度条段内定位；未播放为 0） */
  segmentPositionMs: number;
  /** 当前段总时长毫秒（加载后回读；未知为 null，段内位置按字符估算） */
  segmentDurationMs: number | null;
  /** 章内收听进度 0..1（段偏移 + 段内字符位移；A11 进度条按它映射） */
  chapterProgress: number;
  /** 全部段的起始偏移（点段跳转：段落偏移 → 段索引） */
  queueOffsets: number[];
  /** 播放倍速（0.8–2.0，播放端即时生效） */
  rate: number;
  /** 词级卡拉OK（v0.13.0）：当前朗读词的书级偏移；null=无时间线/未在播放 */
  wordHighlight: { start: number; end: number } | null;
  /** 睡眠定时（v0.11.0）：当前生效模式；null=未开启 */
  sleepMode: SleepTimerMode | null;
  /** minutes 模式的到期时间戳；其余模式为 null */
  sleepDeadline: number | null;
  /** minutes 模式设定的分钟数（UI 标签用；离开页面再回来仍显示准确档位） */
  sleepMinutes: number | null;
  /** 最近一次服务内部错误（等待超时/自动连播失败等），供 UI 非阻塞提示 */
  error: string | null;
}

interface QueueItem {
  ordinal: number;
  jobId: string;
  filePath: string | null;
  text: string;
  /** 锁屏/通知栏展示：章节标题 + 书名 */
  title: string;
  artist?: string;
  startOffset: number;
  endOffset: number;
  /** 词级时间线（v0.13.0，加载时读取伴生 JSON；null=无） */
  words: { offsetMs: number; durationMs: number; word: string }[] | null;
  /** 段时长（加载后回读；null=未知，段内跳转退化为按字符估算） */
  durationMs: number | null;
}

export interface PlaybackDeps {
  audioPlayer: AudioPlayer;
  audioFileStore?: import('@/domain/ports').AudioFileStore;
  generationStore: GenerationStore;
  /** 锁屏/通知栏作者名（书名）；缺省时回落默认文案 */
  projectRepository?: ProjectRepository;
  libraryQuery: import('@/services/library-query').LibraryQueryService;
  readingStateRepository: ReadingStateRepository;
  settingsRepository: SettingsRepository;
  /** 可选：播放某章后自动预生成下一章（v0.8.0，测试可省略） */
  generationService?: GenerationService;
}

export const PLAYBACK_RATES = [0.8, 1.0, 1.2, 1.5, 2.0] as const;

/** 渐弱时长：5 步 × 600ms ≈ 3 秒，睡眠到期先渐弱再暂停 */
const FADE_STEPS = 5;
const FADE_STEP_MS = 600;

export function createPlaybackService(deps: PlaybackDeps) {
  let state: PlaybackState = {
    projectId: null,
    chapterId: null,
    status: 'idle',
    segmentIndex: 0,
    segmentCount: 0,
    segmentStartOffset: null,
    segmentPositionMs: 0,
    segmentDurationMs: null,
    chapterProgress: 0,
    queueOffsets: [],
    rate: 1,
    wordHighlight: null,
    sleepMode: null,
    sleepDeadline: null,
    sleepMinutes: null,
    error: null };
  const listeners = new Set<(state: PlaybackState) => void>();
  let queue: QueueItem[] = [];
  let queueProjectId: string | null = null;
  /** 当前队列所属章节的全文偏移区间（章内进度换算用） */
  let queueChapterStart: number | null = null;
  let queueChapterEnd: number | null = null;
  let lastPersistMs = 0;
  let rate = 1;
  let playbackEpoch = 0;
  let switchToken = 0;
  let pendingReloadIndex: number | null = null;
  let sleepTimerHandle: number | null = null;
  /** 渐弱代次：取消/新定时器/新播放使旧渐弱链失效 */
  let fadeGeneration = 0;
  /** 渐弱链在跑 = 定时器已到期；用于区分"过期状态需清理"与"未来定时器仍有效" */
  let fadingOut = false;
  let sleepMode: SleepTimerMode | null = null;

  /** 使当前渐弱链失效；音量/状态语义由调用方负责 */
  function invalidateFade(): void {
    fadeGeneration += 1;
    fadingOut = false;
  }

  /** 新播放入口统一调用（issue #28）：三个播放入口都要失效旧渐弱链 */
  function invalidateFadeForNewPlayback(): void {
    const wasFading = fadingOut;
    invalidateFade();
    if (wasFading) {
      // 定时器已到期但渐弱被新播放打断：清掉过期的睡眠状态（不动未来定时器）
      sleepMode = null;
      setState({ sleepMode: null, sleepDeadline: null, sleepMinutes: null });
    }
  }

  function cancelSleepTimerInternal(): void {
    if (sleepTimerHandle !== null) {
      clearTimeout(sleepTimerHandle);
      sleepTimerHandle = null;
    }
    sleepMode = null;
    setState({ sleepMode: null, sleepDeadline: null, sleepMinutes: null });
    // 取消进行中的渐弱并立即恢复音量（下次播放也兜底重置）
    invalidateFade();
    void deps.audioPlayer.setVolume(1).catch(() => undefined);
  }

  /** 播放器设置的唯一应用点：每个 load → play 路径都要重新套用倍速与音量 */
  async function applyPlayerSettings(): Promise<void> {
    if (rate !== 1) await deps.audioPlayer.setRate(rate);
    try {
      await deps.audioPlayer.setVolume(1);
    } catch {
      // 音量重置失败不影响播放
    }
  }

  function setState(patch: Partial<PlaybackState>): void {
    state = { ...state, ...patch };
    for (const listener of listeners) listener(state);
  }

  /** 章内进度：段起始偏移 + 段内字符位移（时长未知时位移为 0） */
  function chapterProgressFor(index: number, positionMs: number): number {
    const item = queue[index];
    if (!item || queueChapterStart === null || queueChapterEnd === null) return 0;
    const chars = intraSegmentChars(positionMs, item.durationMs, item.text.length);
    return chapterProgressRatio(queueChapterStart, queueChapterEnd, item.startOffset + chars);
  }

  /** 加载后回读段时长（A11：进度条与段内定位都依赖它，取不到则退化为段起点） */
  async function readSegmentDuration(item: QueueItem, expectedEpoch: number): Promise<number | null> {
    if (item.durationMs !== null) return item.durationMs;
    try {
      const duration = await deps.audioPlayer.getDuration();
      if (expectedEpoch !== playbackEpoch) return null;
      item.durationMs = duration > 0 ? duration : null;
    } catch {
      item.durationMs = null;
    }
    return item.durationMs;
  }

  /** 词级对齐（v0.13.0）：进度 ms → 当前词的书级偏移（词序单调，indexOf 游标累进） */
  function alignWord(item: QueueItem, positionMs: number): { start: number; end: number } | null {
    if (!item.words || item.words.length === 0) return null;
    let cursor = 0;
    for (const word of item.words) {
      if (positionMs < word.offsetMs) break;
      const charIndex = item.text.indexOf(word.word, cursor);
      if (charIndex === -1) continue;
      cursor = charIndex + word.word.length;
      if (positionMs <= word.offsetMs + word.durationMs) {
        return {
          start: item.startOffset + charIndex,
          end: item.startOffset + charIndex + word.word.length };
      }
    }
    return null;
  }

  async function ensureItemFilePath(item: QueueItem, expectedEpoch: number): Promise<string | null> {
    if (item.filePath) return item.filePath;
    const readyPath = await deps.generationService?.waitForSegmentReady?.(item.jobId, item.ordinal);
    if (expectedEpoch !== playbackEpoch || !readyPath) return null;
    item.filePath = readyPath;
    return readyPath;
  }

  async function loadAndPlay(index: number, startOffsetMs = 0): Promise<Result<null>> {
    // 新播放使进行中的渐弱链失效（issue #28：渐弱 3 秒窗口内开播新章会被旧链降音量并暂停）
    invalidateFadeForNewPlayback();
    const expectedEpoch = ++playbackEpoch;
    pendingReloadIndex = null;
    const item = queue[index];
    if (!item) return errError('noQueue');
    // 段未生成完时明确进入等待态，不再把「正在生成」误显示成「播放中」
    setState({ status: 'waiting', error: null });
    const filePath = await ensureItemFilePath(item, expectedEpoch);
    if (expectedEpoch !== playbackEpoch) return ok(null);
    if (!filePath) {
      const failure = errError('audioWaitFailed');
      const message = failure.ok ? '' : failure.error.message;
      setState({ status: 'idle', wordHighlight: null, error: message });
      return failure;
    }
    // 词级时间线随段加载（v0.13.0）：伴生 JSON 读取失败视为无卡拉OK
    if (deps.audioFileStore?.readText) {
      try {
        const raw = await deps.audioFileStore.readText(filePath);
        const parsed = JSON.parse(raw) as { words?: { offsetMs: number; durationMs: number; word: string }[] };
        item.words = Array.isArray(parsed.words) ? parsed.words : null;
      } catch {
        item.words = null;
      }
    }
    if (expectedEpoch !== playbackEpoch) return ok(null);
    setState({ wordHighlight: null });
    await deps.audioPlayer.load(filePath, { title: item.title, artist: item.artist });
    if (expectedEpoch !== playbackEpoch) return ok(null);
    if (startOffsetMs > 0) await deps.audioPlayer.seek(startOffsetMs);
    await applyPlayerSettings();
    if (expectedEpoch !== playbackEpoch) return ok(null);
    await deps.audioPlayer.play();
    await readSegmentDuration(item, expectedEpoch);
    if (expectedEpoch !== playbackEpoch) return ok(null);
    setState({
      status: 'playing',
      segmentIndex: index,
      segmentStartOffset: item.startOffset,
      segmentPositionMs: startOffsetMs,
      segmentDurationMs: item.durationMs,
      chapterProgress: chapterProgressFor(index, startOffsetMs),
      error: null });
    persistPosition(item.ordinal, startOffsetMs);
    return ok(null);
  }

  function persistPosition(segmentOrdinal: number, offsetMs: number): void {
    if (!queueProjectId) return;
    const now = Date.now();
    if (now - lastPersistMs < 1500) return; // 节流
    lastPersistMs = now;
    const chapterId = state.chapterId;
    if (!chapterId) return;
    // 只更新音频位置字段；文本阅读位置（chapter_id/char_offset）由阅读流程维护，互不覆盖
    void deps.readingStateRepository.set({
      projectId: queueProjectId,
      chapterId: null,
      charOffset: null,
      audioSegmentOrdinal: segmentOrdinal,
      audioOffsetMs: Math.round(offsetMs),
      readerMode: null,
      fontSize: null });
  }

  deps.audioPlayer.onProgress((positionMs) => {
    const item = queue[state.segmentIndex];
    if (item && state.status === 'playing') {
      persistPosition(item.ordinal, positionMs);
      // 章内进度随段内位置推进（A11）；只在数值真的变化时写状态，避免每秒整树重渲
      const progress = chapterProgressFor(state.segmentIndex, positionMs);
      if (state.segmentPositionMs !== positionMs || state.chapterProgress !== progress) {
        setState({ segmentPositionMs: positionMs, chapterProgress: progress });
      }
      // 词级对齐（v0.13.0）：当前词变化才更新状态（避免每秒整树渲染）
      const word = alignWord(item, positionMs);
      const prev = state.wordHighlight;
      if ((word?.start ?? null) !== (prev?.start ?? null) || (word?.end ?? null) !== (prev?.end ?? null)) {
        setState({ wordHighlight: word });
      }
    }
  });
  // 自动连播：queue 完结后按 settings 开关取下一章 done 任务续播（RE-2）
  deps.audioPlayer.onPlaybackEnd(() => {
    const next = state.segmentIndex + 1;
    if (next < queue.length) {
      if (sleepMode === 'segment') {
        // 睡眠"播完本段"：暂停并清除
        void deps.audioPlayer.pause().catch(() => undefined);
        setState({ status: 'paused' });
        cancelSleepTimerInternal();
        return;
      }
      loadAndPlay(next).catch((error) => {
        // 下一段文件被删/播放器报错：终止播放并暴露状态（issue #40）
        setState({ status: 'idle', wordHighlight: null });
        console.error('[playback] 段推进失败', error);
      });
    } else {
      setState({ status: 'done' });
      if (sleepMode === 'chapter') {
        // 睡眠"播完本章"：章末不自动连播，清除后暂停
        cancelSleepTimerInternal();
        return;
      }
      autoNextChapter(state.projectId, state.chapterId).catch((error) => {
        console.error('[playback] 自动连播失败', error);
      });
    }
  });

  function pickMatchingJob(
    jobs: GenerationJobRecord[],
    currentInputHash: string | null,
    allowRunningJob: boolean,
  ): GenerationJobRecord | null {
    const scoped = currentInputHash ? jobs.filter((job) => job.inputHash === currentInputHash) : jobs;
    const latestDone = scoped
      .filter((job) => job.status === 'done')
      .reduce<GenerationJobRecord | null>(
        (latest, job) => (latest === null || job.updatedAt > latest.updatedAt ? job : latest),
        null,
      );
    if (latestDone) return latestDone;
    if (!allowRunningJob) return null;
    return scoped
      .filter((job) => job.status === 'running' || job.status === 'pending')
      .reduce<GenerationJobRecord | null>(
        (latest, job) => (latest === null || job.updatedAt > latest.updatedAt ? job : latest),
        null,
      );
  }

  /** 组建章播放队列：优先匹配当前音色 inputHash（playChapter 与自动连播共用） */
  async function buildQueue(
    projectId: string,
    chapterId: string,
    options: { allowRunningJob?: boolean } = {},
  ): Promise<Result<{ segmentCount: number }>> {
    const jobs = await deps.generationStore.listJobsByChapter(projectId, chapterId);
    const currentInputHash = deps.generationService?.resolveChapterInputHash
      ? await deps.generationService.resolveChapterInputHash(projectId, chapterId)
      : null;
    const targetJob = pickMatchingJob(jobs, currentInputHash, options.allowRunningJob ?? false);
    if (!targetJob) return errError('noDoneAudio');

    const allSegments = await deps.generationStore.listSegments(targetJob.id);
    // 失败段不进播放队列：否则等待它就绪只会走到 30s 超时（A4）
    const segments = allSegments.filter(
      (segment) =>
        segment.status !== 'failed' &&
        (targetJob.status !== 'done' || (segment.status === 'done' && segment.filePath !== null)),
    );
    if (segments.length === 0) return errError('noAudioSegments');

    const slice = await deps.libraryQuery.readChapterSlice(projectId, chapterId);
    if (!slice) return errError('chapterOrSourceMissing');
    const { chapter, chapterText } = slice;
    const project = deps.projectRepository ? await deps.projectRepository.get(projectId) : null;

    let cursor = 0;
    queue = [];
    for (const segment of segments) {
      const found = chapterText.indexOf(segment.text, cursor);
      // 优先用计划阶段固化的偏移；旧任务（v9 前）才回退文本反查（A13）
      const startOffset =
        segment.startOffset ?? (found === -1 ? cursor : chapter.startOffset + found);
      const endOffset = segment.endOffset ?? startOffset + segment.text.length;
      queue.push({
        ordinal: segment.ordinal,
        jobId: targetJob.id,
        filePath: segment.status === 'done' ? segment.filePath : null,
        text: segment.text,
        title: chapter.title,
        artist: project?.title,
        startOffset,
        endOffset,
        words: null,
        durationMs: null });
      if (found !== -1) cursor = found + segment.text.length;
    }
    queueProjectId = projectId;
    queueChapterStart = chapter.startOffset;
    queueChapterEnd = chapter.endOffset;
    return ok({ segmentCount: queue.length });
  }

  /** 自动连播（RE-2）：queue 完结后取下一章 done 任务续播；开关持久化于 settings */
  async function autoNextChapter(
    projectId: string | null,
    finishedChapterId: string | null,
  ): Promise<void> {
    if (!projectId || !finishedChapterId) return;
    const enabled = await deps.settingsRepository.get('auto-next-chapter');
    // 'false' 为历史遗留值；'off' 来自设置页开关（issue #99）
    if (enabled === 'false' || enabled === 'off') return;
    const chapters = await deps.libraryQuery.listChapters(projectId);
    const currentIndex = chapters.findIndex((c) => c.id === finishedChapterId);
    const nextChapter = chapters[currentIndex + 1];
    if (!nextChapter) return;
    const played = await playChapter(projectId, nextChapter.id, 0);
    if (!played.ok) {
      setState({ error: errorText('autoNextFailed', { reason: played.error.message }) });
    }
  }

  /**
   * 播放整章：取该章最近一次 done 任务的全部完成段（按序），
   * 段文本顺序回定位到全文偏移（高亮映射），从 startSegmentIndex 段开始播。
   * 成功后触发下一章预生成（v0.8.0：连播零等待，始终只领先播放进度一章）。
   */
  async function playChapter(
    projectId: string,
    chapterId: string,
    startSegmentIndex = 0,
    startOffsetMs = 0,
    startSegmentOrdinal?: number,
  ): Promise<Result<{ segmentCount: number }>> {
    const built = await buildQueue(projectId, chapterId, { allowRunningJob: true });
    if (!built.ok) return built;
    // 断点续听持久化的是段 ordinal；失败段被过滤后队列下标会与 ordinal 错位，按 ordinal 反查
    const startIndex =
      startSegmentOrdinal === undefined
        ? Math.min(Math.max(startSegmentIndex, 0), queue.length - 1)
        : Math.max(
            0,
            queue.findIndex((item) => item.ordinal === startSegmentOrdinal),
          );
    setState({
      projectId,
      chapterId,
      segmentCount: queue.length,
      status: 'waiting',
      segmentIndex: startIndex,
      segmentStartOffset: queue[startIndex].startOffset,
      segmentPositionMs: startOffsetMs,
      segmentDurationMs: null,
      chapterProgress: chapterProgressFor(startIndex, startOffsetMs),
      queueOffsets: queue.map((item) => item.startOffset),
      error: null });
    const loaded = await loadAndPlay(startIndex, startOffsetMs);
    if (!loaded.ok) return loaded;
    void deps.generationService?.pregenUpcomingChapters(projectId, chapterId);
    return ok({ segmentCount: queue.length });
  }

  /** 睡眠到期：音量渐弱后暂停并恢复音量（代次失效防取消/新播放竞态） */
  async function fadeOutAndPause(): Promise<void> {
    const generation = fadeGeneration;
    fadingOut = true;
    for (let step = FADE_STEPS; step >= 1; step--) {
      if (generation !== fadeGeneration) return; // 期间取消或新播放
      try {
        await deps.audioPlayer.setVolume(step / FADE_STEPS);
      } catch {
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, FADE_STEP_MS));
    }
    if (generation !== fadeGeneration) return;
    try {
      await deps.audioPlayer.pause();
    } catch {
      // 暂停失败不阻塞状态更新
    }
    if (generation !== fadeGeneration) {
      // pause() 在途期间开播新章：恢复它，避免旧链误暂停新播放（issue #28）
      try {
        await deps.audioPlayer.play();
      } catch {
        // 恢复失败由新播放链自行兜底
      }
      return;
    }
    setState({ status: 'paused' });
    // 到期即完成：清睡眠状态 + 恢复音量（issue #37）；音量恢复由此处统一负责，
    // 不再在 pause() 后重复 setVolume(1)（此前两次调用只是被测试断言掩盖）
    cancelSleepTimerInternal();
  }

  const api = {
    getState(): PlaybackState {
      return state;
    },

    subscribe(listener: (state: PlaybackState) => void): () => void {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    playChapter,

    async pause(): Promise<void> {
      playbackEpoch += 1;
      await deps.audioPlayer.pause();
      setState({ status: 'paused' });
    },

    async resume(): Promise<void> {
      // 渐弱 3 秒窗口内点"继续播放"同样不能被旧链接管（issue #28）
      invalidateFadeForNewPlayback();
      if (pendingReloadIndex !== null && queue[pendingReloadIndex]) {
        const target = pendingReloadIndex;
        await loadAndPlay(target);
        if (state.projectId && state.chapterId) {
          void deps.generationService?.pregenUpcomingChapters(state.projectId, state.chapterId);
        }
        return;
      }
      await deps.audioPlayer.play();
      setState({ status: 'playing' });
    },

    /** 点段跳转 / 拖动进度到某段起点 */
    async seekToSegment(index: number, offsetMs = 0): Promise<Result<null>> {
      if (queue.length === 0 || state.chapterId === null) return errError('noQueue');
      // 跳段是新播放行为：旧渐弱链不得继续降音量/暂停（issue #28）
      invalidateFadeForNewPlayback();
      const expectedEpoch = ++playbackEpoch;
      pendingReloadIndex = null;
      const clamped = Math.min(Math.max(index, 0), queue.length - 1);
      const item = queue[clamped];
      const filePath = await ensureItemFilePath(item, expectedEpoch);
      if (expectedEpoch !== playbackEpoch) return ok(null);
      if (!filePath) return errError('seekNotReady');
      if (clamped === state.segmentIndex && offsetMs > 0) {
        await deps.audioPlayer.seek(offsetMs);
        await readSegmentDuration(item, expectedEpoch);
        if (expectedEpoch !== playbackEpoch) return ok(null);
        setState({
          segmentPositionMs: offsetMs,
          segmentDurationMs: item.durationMs,
          chapterProgress: chapterProgressFor(clamped, offsetMs) });
        return ok(null);
      }
      await deps.audioPlayer.load(filePath, { title: item.title, artist: item.artist });
      if (expectedEpoch !== playbackEpoch) return ok(null);
      if (offsetMs > 0) await deps.audioPlayer.seek(offsetMs);
      await applyPlayerSettings();
      await deps.audioPlayer.play();
      await readSegmentDuration(item, expectedEpoch);
      if (expectedEpoch !== playbackEpoch) return ok(null);
      setState({
        segmentIndex: clamped,
        status: 'playing',
        segmentStartOffset: item.startOffset,
        segmentPositionMs: offsetMs,
        segmentDurationMs: item.durationMs,
        chapterProgress: chapterProgressFor(clamped, offsetMs) });
      return ok(null);
    },

    /**
     * 收听进度条定位（A11）：拖动回调给的是章内字符偏移，这里反查段下标 +
     * 段内偏移（用段时长把「字符比例」换算回毫秒），再走统一的段跳转。
     * 队列属于别的章节时明确失败，避免在未播放的章节上"拖了没反应"。
     */
    async seekToChapterOffset(
      projectId: string,
      chapterId: string,
      offset: number,
    ): Promise<Result<null>> {
      if (queue.length === 0 || queueProjectId !== projectId) return errError('queueInterrupted');
      if (state.chapterId !== chapterId) return errError('queueInterrupted');
      if (queueChapterStart === null || queueChapterEnd === null) return errError('queueInterrupted');
      const target = Math.min(Math.max(offset, queueChapterStart), queueChapterEnd);
      const index = segmentIndexAtOffset(queue.map((item) => item.startOffset), target);
      const item = queue[index];
      const duration = item ? item.durationMs ?? (await readSegmentDuration(item, playbackEpoch)) : null;
      const offsetMs =
        item && duration !== null && item.text.length > 0
          ? Math.round(
              clampRatio((target - item.startOffset) / item.text.length) * duration,
            )
          : 0;
      return api.seekToSegment(index, offsetMs);
    },

    /**
     * 单文件播放（试听场景）：停掉段队列，独占音频设备。
     */
    async playStandalone(uri: string, meta?: { title?: string; artist?: string }): Promise<Result<null>> {
      // 试听同样独占音频设备：先失效旧渐弱链（issue #28）
      invalidateFadeForNewPlayback();
      playbackEpoch += 1;
      pendingReloadIndex = null;
      queue = [];
      setState({
        projectId: null,
        chapterId: null,
        status: 'playing',
        segmentIndex: 0,
        segmentCount: 0,
        segmentStartOffset: null,
        segmentPositionMs: 0,
        segmentDurationMs: null,
        chapterProgress: 0,
        queueOffsets: [] });
      try {
        await deps.audioPlayer.load(uri, meta);
        await applyPlayerSettings();
        await deps.audioPlayer.play();
        return ok(null);
      } catch (error) {
        setState({ status: 'idle' });
        return errError('playbackFailed', { reason: errorMessage(error) });
      }
    },

    /**
     * 睡眠定时（v0.11.0）：minutes 到期渐弱暂停；chapter 播完本章停（不自动连播）；
     * segment 播完本段停。cancel 清除。
     */
    async setSleepTimer(mode: SleepTimerMode, minutes?: number): Promise<Result<{ deadline: number | null }>> {
      cancelSleepTimerInternal();
      sleepMode = mode;
      setState({ sleepMode: mode, sleepDeadline: null, sleepMinutes: mode === 'minutes' ? minutes ?? null : null });
      if (mode === 'minutes') {
        if (!minutes || minutes <= 0 || minutes > 240) {
          cancelSleepTimerInternal();
          return errError('sleepRange');
        }
        const deadline = Date.now() + minutes * 60_000;
        const tick = (): void => {
          if (Date.now() >= deadline) {
            sleepTimerHandle = null;
            void fadeOutAndPause();
            return;
          }
          sleepTimerHandle = setTimeout(tick, 5000) as unknown as number;
        };
        tick();
        setState({ sleepDeadline: deadline });
        return ok({ deadline });
      }
      return ok({ deadline: null });
    },

    cancelSleepTimer(): void {
      cancelSleepTimerInternal();
    },

    clearError(): void {
      if (state.error !== null) setState({ error: null });
    },

    /** 倍速：播放端即时生效，settings 持久化（F-1） */
    async setRate(next: number): Promise<Result<null>> {
      if (next < 0.5 || next > 3) return errError('rateRange');
      rate = next;
      setState({ rate: next });
      try {
        await applyPlayerSettings();
        await deps.settingsRepository.set('playback-speed', String(rate));
        return ok(null);
      } catch (error) {
        return errError('rateSetFailed', { reason: error instanceof Error ? error.message : String(error) });
      }
    },

    async restoreRate(): Promise<void> {
      const saved = await deps.settingsRepository.get('playback-speed');
      const parsed = saved === null ? 1 : Number(saved);
      if (Number.isFinite(parsed) && parsed > 0) rate = parsed;
      if (rate !== 1) {
        try {
          await deps.audioPlayer.setRate(rate);
        } catch {
          // 静默：下次播放再应用
        }
      }
    },

    /**
     * 音色/韵律切换热更新（路线 B）：
     * - 取消旧音色的进行中生成与后台预生成；
     * - 若当前正在播放或暂停某章某段，从该段起优先合成新音色并无缝续播（或就位待播）。
     */
    async handleBindingsChanged(projectId: string): Promise<void> {
      const activeChapterId =
        state.projectId === projectId && state.chapterId !== null ? state.chapterId : undefined;
      await deps.generationService?.cancelProjectActiveJobs?.(projectId, activeChapterId);
      const activeSession =
        activeChapterId !== undefined &&
        (state.status === 'playing' || state.status === 'paused');
      if (!activeSession || !deps.generationService) {
        if (queueProjectId === projectId) {
          queue = [];
          queueProjectId = null;
        }
        return;
      }

      const token = ++switchToken;
      playbackEpoch += 1;
      const chapterId = state.chapterId!;
      const targetOrdinal = queue[state.segmentIndex]?.ordinal ?? state.segmentIndex;
      const wasPlaying = state.status === 'playing';

      await deps.audioPlayer.pause().catch(() => undefined);
      if (token !== switchToken) return;

      const started = await deps.generationService.startGeneration({
        commandId: `switch-${Date.now()}-${token}`,
        projectId,
        chapterId,
        startOrdinal: targetOrdinal,
      });
      if (!started.ok || token !== switchToken) return;

      const readyPath = await deps.generationService.waitForSegmentReady?.(started.value.jobId, targetOrdinal);
      if (!readyPath || token !== switchToken) return;

      const built = await buildQueue(projectId, chapterId, { allowRunningJob: true });
      if (!built.ok || token !== switchToken) return;

      const targetIndex = Math.max(
        0,
        queue.findIndex((item) => item.ordinal === targetOrdinal),
      );
      setState({
        segmentCount: queue.length,
        segmentIndex: targetIndex,
        segmentStartOffset: queue[targetIndex]?.startOffset ?? state.segmentStartOffset,
        segmentPositionMs: 0,
        segmentDurationMs: null,
        chapterProgress: chapterProgressFor(targetIndex, 0),
        queueOffsets: queue.map((item) => item.startOffset),
      });

      if (wasPlaying) {
        await loadAndPlay(targetIndex);
        if (token === switchToken) {
          void deps.generationService.pregenUpcomingChapters(projectId, chapterId);
        }
      } else {
        pendingReloadIndex = targetIndex;
      }
    },

    stop(): void {
      playbackEpoch += 1;
      switchToken += 1;
      pendingReloadIndex = null;
      deps.audioPlayer.release();
      queue = [];
      queueChapterStart = null;
      queueChapterEnd = null;
      setState({
        status: 'idle',
        chapterId: null,
        segmentIndex: 0,
        segmentCount: 0,
        segmentStartOffset: null,
        segmentPositionMs: 0,
        segmentDurationMs: null,
        chapterProgress: 0,
        queueOffsets: [],
        wordHighlight: null });
    } };

  // 锁屏上一/下一段：映射到当前段队列，通勤盲操不依赖屏幕（A10）
  deps.audioPlayer.onNextRequested?.(() => {
    if (state.segmentIndex + 1 < state.segmentCount) {
      void api.seekToSegment(state.segmentIndex + 1);
    }
  });
  deps.audioPlayer.onPrevRequested?.(() => {
    const target = Math.max(0, state.segmentIndex - 1);
    if (target !== state.segmentIndex) void api.seekToSegment(target);
  });
  return api;
}

export type PlaybackService = ReturnType<typeof createPlaybackService>;

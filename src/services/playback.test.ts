import { describe, expect, it, vi } from 'vitest';

import { createGenerationService } from './generation';
import { createImportService } from './import';
import { createPlaybackService } from './playback';

import {
  FakeAudioFileStore,
  FakeAudioPlayer,
  FakeBindingRepository,
  FakeSettingsRepository,
  FakeGenerationStore,
  FakeLibraryRepository,
  FakeProjectRepository,
  FakeReceiptStore,
  FakeReadingStateRepository,
  FakeRequestLogRepository,
  FakeSourceFileStore,
  FakeTtsGateway,
  textToBytes,
} from './fakes';

async function setupWithGeneratedChapter(audioPlayerOverride?: FakeAudioPlayer) {
  const project = { id: 'p1', title: '示例', description: '', tags: [], revision: 0, createdAt: 1, updatedAt: 1 };
  const projects = new FakeProjectRepository([project]);
  const library = new FakeLibraryRepository([project]);
  const files = new FakeSourceFileStore();
  const tts = new FakeTtsGateway();
  const audio = new FakeAudioFileStore();
  const bindings = new FakeBindingRepository();
  const generationStore = new FakeGenerationStore();
  const readingStates = new FakeReadingStateRepository();
  const receipts = new FakeReceiptStore();

  const importService = createImportService({
    filePicker: { pickTextFile: async () => null },
    libraryRepository: library,
    sourceFileStore: files,
    receiptStore: receipts,
  });
  const filler = '夜里落了细雨，屋檐下的灯忽明忽暗，街上行人渐渐少了，远处传来更夫的梆子声。';
  await importService.importSource({
    commandId: 'c-import',
    projectId: 'p1',
    fileName: 'n.txt',
    bytes: textToBytes(`第一章 起\n${filler.repeat(30)}第二段在这之后。${filler.repeat(10)}第三段收尾。\n第二章 承\n${filler.repeat(6)}第二章正文收束。`),
  });
  await bindings.upsert({ projectId: 'p1', targetType: 'narrator', targetId: null, voiceId: 'zh-CN-XiaoxiaoNeural', providerParamsJson: '{}' });
  const chapters = await library.listChapters('p1');
  const libraryQuery = (await import('./library-query')).createLibraryQueryService({
    libraryRepository: library,
    splitProposalRepository: {
      insert: async () => undefined,
      get: async () => null,
      setStatus: async () => undefined,
      setPreviousJson: async () => undefined,
    },
    sourceFileStore: files,
  });
  const generation = createGenerationService({
    projectRepository: projects,
    libraryRepository: library,
    libraryQuery,
    sourceFileStore: files,
    bindingRepository: bindings,
    generationStore,
    ttsGateway: tts,
    audioFileStore: audio,
    requestLogRepository: new FakeRequestLogRepository(),
    receiptStore: receipts,
    settingsRepository: new FakeSettingsRepository(),
    characterRepository: {
      list: async () => [] as import('@/domain/types').CharacterRecord[],
      get: async () => null,
      insert: async () => undefined,
      update: async () => undefined,
      delete: async () => undefined,
    },
  });
  const started = await generation.startGeneration({ commandId: 'c-gen', projectId: 'p1', chapterId: chapters[0].id });
  if (!started.ok) throw new Error(started.error.message);
  await new Promise((resolve) => setTimeout(resolve, 20));

  const audioPlayer = audioPlayerOverride ?? new FakeAudioPlayer();
  const settingsRepository = new (await import('./fakes')).FakeSettingsRepository();
  const playback = createPlaybackService({
    audioPlayer,
    audioFileStore: audio,
    generationStore,
    projectRepository: projects,
    libraryQuery,
    settingsRepository,
    readingStateRepository: readingStates,
    generationService: generation,
  });
  return { projects, library, files, bindings, generationStore, readingStates, chapters, started, audioPlayer, playback, generation };
}

describe('P3 播放服务', () => {
  it('播放整章：段队列就位、偏移映射单调递增、段尾自动推进', async () => {
    const s = await setupWithGeneratedChapter();
    const states: { segmentIndex: number; segmentStartOffset: number | null }[] = [];
    s.playback.subscribe((state) =>
      states.push({ segmentIndex: state.segmentIndex, segmentStartOffset: state.segmentStartOffset }),
    );

    const played = await s.playback.playChapter('p1', s.chapters[0].id);
    expect(played.ok).toBe(true);
    if (!played.ok) return;
    const total = played.value.segmentCount;
    expect(total).toBeGreaterThanOrEqual(2);

    const state = s.playback.getState();
    expect(state.status).toBe('playing');
    expect(state.queueOffsets.length).toBe(total);
    // 偏移来自计划阶段固化的段记录，而非文本反查（A13）
    const planned = await s.generationStore.listSegments(s.started.value.jobId);
    expect(state.queueOffsets).toEqual(planned.map((segment) => segment.startOffset));
    // 偏移映射单调递增
    for (let i = 1; i < state.queueOffsets.length; i++) {
      expect(state.queueOffsets[i]).toBeGreaterThan(state.queueOffsets[i - 1]);
    }
    expect(s.audioPlayer.loaded.length).toBe(1);

    // 段尾推进到下一段（等待异步 load 完成）
    s.audioPlayer.fireEnd();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(s.playback.getState().segmentIndex).toBe(1);
    // 最后一段结束后进入 done；若下一章已被预生成（v0.8.0），自动连播接续下一章
    for (let i = 1; i < total; i++) {
      s.audioPlayer.fireEnd();
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    await new Promise((resolve) => setTimeout(resolve, 40));
    const finalState = s.playback.getState();
    const nextJobs = await s.generation.listJobsByChapter('p1', s.chapters[1].id);
    if (nextJobs.some((job) => job.status === 'done')) {
      expect(finalState.status).toBe('playing');
      expect(finalState.chapterId).toBe(s.chapters[1].id);
    } else {
      expect(finalState.status).toBe('done');
    }
  });

  it('锁屏元数据：load 带章节标题与书名（A10）', async () => {
    const s = await setupWithGeneratedChapter();
    const played = await s.playback.playChapter('p1', s.chapters[0].id);
    expect(played.ok).toBe(true);
    expect(s.audioPlayer.loadedMeta[0]).toEqual({
      title: s.chapters[0].title,
      artist: '示例',
    });
  });

  it('远程下一段按键映射到段队列（A10）', async () => {
    const s = await setupWithGeneratedChapter();
    await s.playback.playChapter('p1', s.chapters[0].id);
    const before = s.playback.getState().segmentIndex;
    s.audioPlayer.fireNext();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(s.playback.getState().segmentIndex).toBe(before + 1);
  });

  it('播放器端口可查询位置与时长（A12）', async () => {
    const s = await setupWithGeneratedChapter();
    s.audioPlayer.durationMs = 4200;
    s.audioPlayer.fireProgress(1234);
    expect(await s.audioPlayer.getPosition()).toBe(1234);
    expect(await s.audioPlayer.getDuration()).toBe(4200);
  });

  it('加载后回读段时长：段内位置与章内进度随进度回调推进（A11）', async () => {
    const s = await setupWithGeneratedChapter();
    s.audioPlayer.durationMs = 4000;
    const played = await s.playback.playChapter('p1', s.chapters[0].id);
    expect(played.ok).toBe(true);
    if (!played.ok) return;
    const state = s.playback.getState();
    // 时长回读进了状态（进度条 / 段内定位的基准）
    expect(state.segmentDurationMs).toBe(4000);
    expect(state.segmentPositionMs).toBe(0);
    // 段内播到一半：位置前进，章内进度前进且不过段尾
    s.audioPlayer.fireProgress(2000);
    const next = s.playback.getState();
    expect(next.segmentPositionMs).toBe(2000);
    expect(next.chapterProgress).toBeGreaterThan(state.chapterProgress);
    expect(next.chapterProgress).toBeLessThanOrEqual(1);
  });

  it('章内进度条定位：字符偏移反查段与段内毫秒（A11）', async () => {
    const s = await setupWithGeneratedChapter();
    s.audioPlayer.durationMs = 4000;
    const played = await s.playback.playChapter('p1', s.chapters[0].id);
    expect(played.ok).toBe(true);
    if (!played.ok) return;
    const chapter = s.chapters[0];
    const offsets = s.playback.getState().queueOffsets;
    const second = offsets[1];
    // 拖到第二段 1/4 处：应定位到第 2 段（下标 1），段内位置 = 0.25 × 4000
    const planned = (await s.generationStore.listSegments(s.started.value.jobId)).find(
      (segment) => segment.startOffset === second,
    );
    expect(planned).toBeDefined();
    const segmentLength = planned!.text.length;
    const target = second + Math.round(segmentLength / 4);
    const seeked = await s.playback.seekToChapterOffset('p1', chapter.id, target);
    expect(seeked.ok).toBe(true);
    if (!seeked.ok) return;
    const state = s.playback.getState();
    expect(state.segmentIndex).toBe(1);
    // 段内位置 ≈ 1/4 × 4s（字符比例换算有 1 字内的取整误差）
    expect(Math.abs(state.segmentPositionMs - 1000)).toBeLessThan(50);
    expect(s.audioPlayer.seeks.length).toBeGreaterThan(0);
  });

  it('队列属别的章节时进度定位明确失败（A11）', async () => {
    const s = await setupWithGeneratedChapter();
    const played = await s.playback.playChapter('p1', s.chapters[0].id);
    expect(played.ok).toBe(true);
    const seeked = await s.playback.seekToChapterOffset('p1', s.chapters[1].id, s.chapters[1].startOffset);
    expect(seeked.ok).toBe(false);
    if (seeked.ok) return;
    expect(seeked.error.code).toBe('invalid');
  });

  it('seekToSegment：跨段跳转加载对应文件并更新高亮偏移', async () => {
    const s = await setupWithGeneratedChapter();
    const played = await s.playback.playChapter('p1', s.chapters[0].id);
    if (!played.ok) return;
    const total = played.value.segmentCount;

    await new Promise((resolve) => setTimeout(resolve, 10));
    const seeked = await s.playback.seekToSegment(total - 1);
    expect(seeked.ok).toBe(true);
    const state = s.playback.getState();
    expect(state.segmentIndex).toBe(total - 1);
    expect(state.segmentStartOffset).toBe(state.queueOffsets[total - 1]);
    expect(s.audioPlayer.loaded.length).toBe(2); // 初始 + 跳转
  });

  it('playChapter 从保存的段序号与段内偏移续播（A2）', async () => {
    const s = await setupWithGeneratedChapter();
    const played = await s.playback.playChapter('p1', s.chapters[0].id, 1, 750);
    expect(played.ok).toBe(true);
    if (!played.ok) return;
    expect(s.playback.getState().segmentIndex).toBe(1);
    expect(s.audioPlayer.seeks).toContain(750);
    const persisted = await s.readingStates.get('p1');
    expect(persisted?.audioSegmentOrdinal).toBe(1);
    expect(persisted?.audioOffsetMs).toBe(750);
  });

  it('段跳转后保持倍速，不再回退到 1.0×（A3）', async () => {
    const s = await setupWithGeneratedChapter();
    const played = await s.playback.playChapter('p1', s.chapters[0].id);
    expect(played.ok).toBe(true);
    if (!played.ok) return;
    await s.playback.setRate(1.5);
    expect(s.audioPlayer.rate).toBe(1.5);
    await s.playback.seekToSegment(1);
    expect(s.audioPlayer.rate).toBe(1.5);
  });

  it('失败段不进入播放队列（A4）', async () => {
    const s = await setupWithGeneratedChapter();
    const job = (await s.generationStore.listJobsByChapter('p1', s.chapters[0].id))[0];
    const segments = await s.generationStore.listSegments(job.id);
    await s.generationStore.updateSegment(segments[0].id, { status: 'failed', filePath: null, error: '模拟失败' });

    const played = await s.playback.playChapter('p1', s.chapters[0].id);
    expect(played.ok).toBe(true);
    if (!played.ok) return;
    expect(played.value.segmentCount).toBe(segments.length - 1);
  });

  it('等待段就绪失败：回到 idle 并透出错误（A4）', async () => {
    const s = await setupWithGeneratedChapter();
    const job = (await s.generationStore.listJobsByChapter('p1', s.chapters[0].id))[0];
    const segments = await s.generationStore.listSegments(job.id);
    await s.generationStore.updateJob(job.id, { status: 'running' });
    await s.generationStore.updateSegment(segments[0].id, { status: 'pending', filePath: null });
    const original = s.generation.waitForSegmentReady.bind(s.generation);
    s.generation.waitForSegmentReady = async () => null;
    try {
      const played = await s.playback.playChapter('p1', s.chapters[0].id);
      expect(played.ok).toBe(false);
      expect(s.playback.getState().status).toBe('idle');
      expect(s.playback.getState().error).toContain('等待音频');
    } finally {
      s.generation.waitForSegmentReady = original;
    }
  });

  it('段尾预取：起播当前段时就为下一段订阅就绪，段尾推进不再从零等 30 秒（A4）', async () => {
    const s = await setupWithGeneratedChapter();
    const job = (await s.generationStore.listJobsByChapter('p1', s.chapters[0].id))[0];
    const segments = await s.generationStore.listSegments(job.id);
    // 只留首段已生成：下一段在段尾推进前都处于"未就绪"
    await s.generationStore.updateJob(job.id, { status: 'running', progress: 1 });
    for (const segment of segments.slice(1)) {
      await s.generationStore.updateSegment(segment.id, { status: 'pending', filePath: null });
    }

    const waits: { ordinal: number; timeoutMs: number | undefined }[] = [];
    let resolvePrefetch: ((path: string | null) => void) | null = null;
    const realWait = s.generation.waitForSegmentReady.bind(s.generation);
    s.generation.waitForSegmentReady = (jobId: string, ordinal: number, timeoutMs?: number) => {
      waits.push({ ordinal, timeoutMs });
      // 0ms 窗口 = 立即复查（真实实现会立刻查一次存储层）
      if (timeoutMs === 0) return Promise.resolve(null);
      return new Promise<string | null>((resolve) => {
        resolvePrefetch = resolve;
      });
    };
    try {
      const played = await s.playback.playChapter('p1', s.chapters[0].id);
      expect(played.ok).toBe(true);
      // 起播即完成预取订阅：等待的是下一段，窗口为段尾预取窗口（30s）而非前台 10s
      expect(waits).toHaveLength(1);
      expect(waits[0].ordinal).toBe(segments[1].ordinal);
      expect(waits[0].timeoutMs).toBe(30_000);

      // 下一段在段尾前就绪：段尾推进复用这次订阅，无需第二次等待
      resolvePrefetch!('fake://audio/prefetched.mp3');
      await new Promise((resolve) => setTimeout(resolve, 10));
      s.audioPlayer.fireEnd();
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(waits).toHaveLength(1);
      expect(s.playback.getState().segmentIndex).toBe(1);
      expect(s.playback.getState().status).toBe('playing');
      expect(s.playback.getState().pendingSegmentIndex).toBeNull();
    } finally {
      s.generation.waitForSegmentReady = realWait;
    }
  });

  it('段尾预取未就绪：等待中透出待合成段号，超时回到明确错误（A4）', async () => {
    const s = await setupWithGeneratedChapter();
    const job = (await s.generationStore.listJobsByChapter('p1', s.chapters[0].id))[0];
    const segments = await s.generationStore.listSegments(job.id);
    await s.generationStore.updateJob(job.id, { status: 'running', progress: 1 });
    for (const segment of segments.slice(1)) {
      await s.generationStore.updateSegment(segment.id, { status: 'pending', filePath: null });
    }

    const waitingSnapshots: { status: string; pendingSegmentIndex: number | null }[] = [];
    s.playback.subscribe((state) => waitingSnapshots.push({ status: state.status, pendingSegmentIndex: state.pendingSegmentIndex }));
    const original = s.generation.waitForSegmentReady.bind(s.generation);
    // 段从来没就绪：与 30 秒超时返 null 同语义，这里直接立刻返回
    s.generation.waitForSegmentReady = async () => null;
    try {
      await s.playback.playChapter('p1', s.chapters[0].id);
      s.audioPlayer.fireEnd();
      await new Promise((resolve) => setTimeout(resolve, 10));
      // 等待窗口内状态为 waiting 且指明在等第 2 段（UI 显示"正在合成第 2/N 段"）
      expect(waitingSnapshots.some((snap) => snap.status === 'waiting' && snap.pendingSegmentIndex === 1)).toBe(true);
      const state = s.playback.getState();
      expect(state.status).toBe('idle');
      expect(state.error).toContain('等待音频');
      expect(state.pendingSegmentIndex).toBeNull();
    } finally {
      s.generation.waitForSegmentReady = original;
    }
  });

  it('已有段尾预取时跳段：只花前台 10 秒窗口，不叠加第二次 30 秒等待（A4）', async () => {
    const s = await setupWithGeneratedChapter();
    const job = (await s.generationStore.listJobsByChapter('p1', s.chapters[0].id))[0];
    const segments = await s.generationStore.listSegments(job.id);
    await s.generationStore.updateJob(job.id, { status: 'running', progress: 1 });
    for (const segment of segments.slice(1)) {
      await s.generationStore.updateSegment(segment.id, { status: 'pending', filePath: null });
    }

    const waits: { ordinal: number; timeoutMs: number }[] = [];
    let resolvePrefetch: ((path: string | null) => void) | null = null;
    const realWait = s.generation.waitForSegmentReady.bind(s.generation);
    s.generation.waitForSegmentReady = (jobId: string, ordinal: number, timeoutMs = 30_000) => {
      waits.push({ ordinal, timeoutMs });
      // 30s = 段尾预取的"就绪订阅"：由测试手动放行，模拟下一段还没合成完
      if (timeoutMs >= 30_000) {
        return new Promise<string | null>((resolve) => {
          resolvePrefetch = resolve;
        });
      }
      // 前台窗口（0 = 即时复查 / 10s = 前台等待）：窗口用尽即未就绪，同真实实现
      return Promise.resolve(null);
    };
    try {
      const played = await s.playback.playChapter('p1', s.chapters[0].id);
      expect(played.ok).toBe(true);
      expect(waits[0].ordinal).toBe(segments[1].ordinal);
      expect(waits[0].timeoutMs).toBe(30_000);

      // 跳到尚未就绪的下一段：用前台 10 秒窗口拿明确错误，不再排第二次 30 秒等待
      const seeked = await s.playback.seekToSegment(1);
      expect(waits.filter((wait) => wait.timeoutMs >= 30_000)).toHaveLength(1);
      expect(waits).toContainEqual({ ordinal: segments[1].ordinal, timeoutMs: 10_000 });
      expect(seeked.ok).toBe(false);
      if (seeked.ok) return;
      expect(seeked.error.code).toBe('invalid');
      // 失败也要可见：state.error 经页面 toast 透出（hook 级 error 无人消费）
      expect(s.playback.getState().error).toContain('尚未就绪');

      // 段随后就绪（段尾预取把结果写回队列项）：再跳一次直接命中，不再有任何等待
      resolvePrefetch!('fake://audio/prefetched.mp3');
      await new Promise((resolve) => setTimeout(resolve, 10));
      const waitCountBeforeRetry = waits.length;
      const retried = await s.playback.seekToSegment(1);
      expect(waits.length).toBe(waitCountBeforeRetry);
      expect(retried.ok).toBe(true);
      expect(s.playback.getState().segmentIndex).toBe(1);
    } finally {
      s.generation.waitForSegmentReady = realWait;
    }
  });

  it('未预取的段跳转：前台等待窗口收敛到 10 秒而非默认 30 秒（A4）', async () => {
    const s = await setupWithGeneratedChapter();
    const job = (await s.generationStore.listJobsByChapter('p1', s.chapters[0].id))[0];
    const segments = await s.generationStore.listSegments(job.id);
    await s.generationStore.updateJob(job.id, { status: 'running', progress: 1 });
    // 只留末段已生成：起播末段（无后继可预取），再跳回未就绪的首段
    await s.generationStore.updateSegment(segments[0].id, { status: 'pending', filePath: null });

    const observed: (number | undefined)[] = [];
    const realWait = s.generation.waitForSegmentReady.bind(s.generation);
    try {
      // 从末段起播：队列已就位，且末段没有后继可预取
      const played = await s.playback.playChapter('p1', s.chapters[0].id, segments.length - 1);
      expect(played.ok).toBe(true);
      expect(s.playback.getState().segmentIndex).toBe(segments.length - 1);
      s.generation.waitForSegmentReady = async (jobId: string, ordinal: number, timeoutMs?: number) => {
        observed.push(timeoutMs);
        return null;
      };
      // 跳回未就绪的首段：没有预取可用 → 走前台窗口（10s），而不是默认 30s
      const seeked = await s.playback.seekToSegment(0);
      expect(seeked.ok).toBe(false);
      expect(observed).toContain(10_000);
      expect(observed).not.toContain(30_000);
    } finally {
      s.generation.waitForSegmentReady = realWait;
    }
  });

  it('段尾预取仍未就绪：段尾推进只等前台 10 秒窗口，不叠加第二次 30 秒（A4）', async () => {
    const s = await setupWithGeneratedChapter();
    const job = (await s.generationStore.listJobsByChapter('p1', s.chapters[0].id))[0];
    const segments = await s.generationStore.listSegments(job.id);
    await s.generationStore.updateJob(job.id, { status: 'running', progress: 1 });
    for (const segment of segments.slice(1)) {
      await s.generationStore.updateSegment(segment.id, { status: 'pending', filePath: null });
    }

    const waits: { ordinal: number; timeoutMs: number | undefined }[] = [];
    const realWait = s.generation.waitForSegmentReady.bind(s.generation);
    // 预取订阅挂住不放行（模拟下一段在段尾仍未合成完）；其余窗口一律"未就绪"
    s.generation.waitForSegmentReady = (jobId: string, ordinal: number, timeoutMs?: number) => {
      waits.push({ ordinal, timeoutMs });
      void jobId;
      if (timeoutMs !== undefined && timeoutMs >= 30_000) return new Promise<string | null>(() => undefined);
      return Promise.resolve(null);
    };
    try {
      const played = await s.playback.playChapter('p1', s.chapters[0].id);
      expect(played.ok).toBe(true);
      expect(waits).toContainEqual({ ordinal: segments[1].ordinal, timeoutMs: 30_000 });
      vi.useFakeTimers();
      s.audioPlayer.fireEnd();
      // 段尾推进复用预取：最多再等前台 10 秒窗口，超时即明确错误；
      // 若未复用预取而回落到默认长等待（undefined → 30 秒），这里就不会有明确错误态
      await vi.advanceTimersByTimeAsync(10_000);
      expect(waits.some((wait) => wait.timeoutMs === undefined)).toBe(false);
      const state = s.playback.getState();
      expect(state.status).toBe('idle');
      expect(state.error).toContain('等待音频');
      expect(state.pendingSegmentIndex).toBeNull();
    } finally {
      vi.useRealTimers();
      s.generation.waitForSegmentReady = realWait;
    }
  });

  it('stop() 同步清空 projectId：避免停止后仍被当作"该项目正在播"（A4）', async () => {
    const s = await setupWithGeneratedChapter();
    const played = await s.playback.playChapter('p1', s.chapters[0].id);
    expect(played.ok).toBe(true);
    expect(s.playback.getState().projectId).toBe('p1');
    s.playback.stop();
    expect(s.playback.getState().projectId).toBeNull();
    expect(s.playback.getState().chapterId).toBeNull();
    expect(s.playback.getState().status).toBe('idle');
  });

  it('等待段合成时切换音色：等待态退出，空队列不卡在"正在合成第 N/M 段"（A4）', async () => {
    const s = await setupWithGeneratedChapter();
    const job = (await s.generationStore.listJobsByChapter('p1', s.chapters[0].id))[0];
    const segments = await s.generationStore.listSegments(job.id);
    await s.generationStore.updateJob(job.id, { status: 'running', progress: 0 });
    await s.generationStore.updateSegment(segments[0].id, { status: 'pending', filePath: null });

    const realWait = s.generation.waitForSegmentReady.bind(s.generation);
    const gate: { release: ((path: string | null) => void) | null } = { release: null };
    const pendingWait = new Promise<string | null>((resolve) => {
      gate.release = resolve;
    });
    s.generation.waitForSegmentReady = (jobId: string, ordinal: number, timeoutMs?: number) => {
      void jobId;
      void ordinal;
      if (timeoutMs === 0) return Promise.resolve(null);
      return pendingWait;
    };
    try {
      const playing = s.playback.playChapter('p1', s.chapters[0].id);
      await new Promise((resolve) => setTimeout(resolve, 20));
      // 首段未生成：正处在"等待合成"窗口，UI 会显示"正在合成第 1/M 段"
      expect(s.playback.getState().status).toBe('waiting');
      expect(s.playback.getState().pendingSegmentIndex).toBe(0);
      await s.playback.handleBindingsChanged('p1');
      // 队列已作废：非播放/暂停的早退分支必须把等待态收掉，否则空队列上 UI 永久卡住
      expect(s.playback.getState().status).toBe('idle');
      expect(s.playback.getState().pendingSegmentIndex).toBeNull();
      gate.release!(null);
      await playing;
    } finally {
      s.generation.waitForSegmentReady = realWait;
    }
  });

  it('本章没有已完成音频时给出明确错误', async () => {
    const s = await setupWithGeneratedChapter();
    const played = await s.playback.playChapter('p1', 'ch-不存在');
    expect(played.ok).toBe(false);
    if (played.ok) return;
    expect(played.error.message).toContain('生成');
  });

  it('播放进度写 reading_state 且不覆盖文本阅读位置', async () => {
    const s = await setupWithGeneratedChapter();
    // 先保存文本阅读位置
    await s.readingStates.set({ projectId: 'p1', chapterId: s.chapters[0].id, charOffset: 123, audioSegmentOrdinal: null, audioOffsetMs: null, readerMode: null, fontSize: null });
    vi.useFakeTimers();
    try {
      await s.playback.playChapter('p1', s.chapters[0].id);
      // loadAndPlay 的写入占满 1500ms 节流窗：推进时间越过窗口后进度写入才生效
      vi.advanceTimersByTime(1500);
      s.audioPlayer.fireProgress(500);
      const state = await s.readingStates.get('p1');
      expect(state).not.toBeNull();
      expect(state!.charOffset).toBe(123); // 文本位置保留
      expect(state!.audioOffsetMs).toBe(500); // 进度回调持久化音频位置
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('v0.8.0 睡眠渐弱与章节预生成', () => {
  it('睡眠到期：音量渐弱 5 步后暂停并恢复音量', async () => {
    const s = await setupWithGeneratedChapter();
    await s.playback.playChapter('p1', s.chapters[0].id);
    vi.useFakeTimers();
    try {
      await s.playback.setSleepTimer('minutes', 1);
      // 轮询 5s 一次，t=60s 到期；渐弱 5 步 × 600ms ≈ 3s 后暂停
      await vi.advanceTimersByTimeAsync(65_000);
      expect(s.playback.getState().status).toBe('paused');
      const vols = s.audioPlayer.volumes;
      // 渐弱 5 步（1→0.2）+ 完成时 cancelSleepTimerInternal 统一恢复音量（issue #37，无重复调用）
      expect(vols.slice(-6)).toEqual([1, 0.8, 0.6, 0.4, 0.2, 1]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('取消定时器：渐弱中断、音量立即恢复、不再暂停', async () => {
    const s = await setupWithGeneratedChapter();
    await s.playback.playChapter('p1', s.chapters[0].id);
    vi.useFakeTimers();
    try {
      await s.playback.setSleepTimer('minutes', 1);
      // 推进到 deadline 后第一步渐弱，停在 600ms 等待中
      await vi.advanceTimersByTimeAsync(60_500);
      s.playback.cancelSleepTimer();
      await vi.advanceTimersByTimeAsync(5_000);
      expect(s.playback.getState().status).toBe('playing'); // 未被暂停
      expect(s.audioPlayer.volumes.every((v) => v === 1)).toBe(true); // 从未降到低音量
    } finally {
      vi.useRealTimers();
    }
  });

  it('播放成功触发下一章预生成（连播零等待）', async () => {
    const s = await setupWithGeneratedChapter();
    const played = await s.playback.playChapter('p1', s.chapters[0].id);
    expect(played.ok).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 20));
    const jobs = await s.generation.listJobsByChapter('p1', s.chapters[1].id);
    expect(jobs.length).toBe(1);
    expect(['pending', 'running', 'done']).toContain(jobs[0].status);
  });
});

describe('v0.11.0 睡眠模式', () => {
  it('播完本段停：段尾暂停并清除睡眠', async () => {
    const s = await setupWithGeneratedChapter();
    await s.playback.playChapter('p1', s.chapters[0].id);
    const set = await s.playback.setSleepTimer('segment');
    expect(set.ok).toBe(true);
    s.audioPlayer.fireEnd();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(s.playback.getState().status).toBe('paused');
    expect(s.playback.getState().sleepMode).toBeNull();
  });

  it('播完本章停：段内照常推进，章末不自动连播', async () => {
    const s = await setupWithGeneratedChapter();
    const played = await s.playback.playChapter('p1', s.chapters[0].id);
    if (!played.ok) return;
    const total = played.value.segmentCount;
    await s.playback.setSleepTimer('chapter');
    // 段内推进不受影响
    s.audioPlayer.fireEnd();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(s.playback.getState().segmentIndex).toBe(1);
    // 推进到章末
    for (let i = 1; i < total; i++) {
      s.audioPlayer.fireEnd();
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    await new Promise((resolve) => setTimeout(resolve, 40));
    // 章末：不自动连播（即使下一章已预生成），睡眠清除
    expect(s.playback.getState().sleepMode).toBeNull();
    expect(s.playback.getState().status).not.toBe('playing');
  });

  it('取消睡眠：状态清空', async () => {
    const s = await setupWithGeneratedChapter();
    await s.playback.setSleepTimer('minutes', 15);
    expect(s.playback.getState().sleepMode).toBe('minutes');
    expect(s.playback.getState().sleepMinutes).toBe(15);
    s.playback.cancelSleepTimer();
    expect(s.playback.getState().sleepMode).toBeNull();
    expect(s.playback.getState().sleepDeadline).toBeNull();
    expect(s.playback.getState().sleepMinutes).toBeNull();
  });
});

describe('v0.13.0 词级卡拉OK对齐', () => {
  it('合成段带时间线：进度回调对齐当前词（书级偏移）', async () => {
    const s = await setupWithGeneratedChapter();
    const played = await s.playback.playChapter('p1', s.chapters[0].id);
    expect(played.ok).toBe(true);
    if (!played.ok) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
    const base = s.playback.getState().queueOffsets[0];
    s.audioPlayer.fireProgress(300); // 100–500ms → 第 1 词（段文本前 2 字）
    expect(s.playback.getState().wordHighlight).toEqual({ start: base, end: base + 2 });
    s.audioPlayer.fireProgress(700); // 500ms 后 → 第 2 词
    expect(s.playback.getState().wordHighlight).toEqual({ start: base + 2, end: base + 4 });
  });

  it('无时间线：wordHighlight 保持 null（降级）', async () => {
    const s = await setupWithGeneratedChapter();
    await s.playback.playChapter('p1', s.chapters[0].id);
    expect(s.playback.getState().wordHighlight).toBeNull();
  });
});

describe('issue #28/#37 渐弱竞态与状态清理', () => {
  type Harness = Awaited<ReturnType<typeof setupWithGeneratedChapter>>;

  /** 真实定时器下完成 setup/开播，再切假定时器推进到到期后首步（t=60.2s，尚无 <1 的音量） */
  async function withFadeInProgress(
    run: (s: Harness) => Promise<void>,
    player?: FakeAudioPlayer,
  ): Promise<void> {
    const s = await setupWithGeneratedChapter(player);
    await s.playback.playChapter('p1', s.chapters[0].id);
    vi.useFakeTimers();
    try {
      await s.playback.setSleepTimer('minutes', 1);
      await vi.advanceTimersByTimeAsync(60_200);
      await run(s);
    } finally {
      vi.useRealTimers();
    }
  }

  it('渐弱进行中开播新章：不被旧渐弱链降音量/暂停，且过期睡眠状态清除', async () => {
    await withFadeInProgress(async (s) => {
      await s.playback.playChapter('p1', s.chapters[1].id);
      expect(s.playback.getState().status).toBe('playing');
      await vi.advanceTimersByTimeAsync(10_000); // 旧渐弱链窗口过去
      expect(s.playback.getState().status).toBe('playing');
      // 渐弱最多 4 次 <1；旧链若继续跑必然 >0，此处必须为 0
      expect(s.audioPlayer.volumes.filter((v) => v < 1)).toEqual([]);
      expect(s.playback.getState().sleepMode).toBeNull();
      expect(s.playback.getState().sleepDeadline).toBeNull();
    });
  });

  it('渐弱进行中 resume：旧链不再接管播放', async () => {
    await withFadeInProgress(async (s) => {
      await s.playback.resume();
      await vi.advanceTimersByTimeAsync(10_000);
      expect(s.playback.getState().status).toBe('playing');
      expect(s.audioPlayer.volumes.filter((v) => v < 1)).toEqual([]);
      expect(s.audioPlayer.pauses).toBe(0);
    });
  });

  it('渐弱进行中跳段：旧链不再降音量/暂停', async () => {
    await withFadeInProgress(async (s) => {
      await s.playback.seekToSegment(1);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(s.playback.getState().status).toBe('playing');
      expect(s.audioPlayer.volumes.filter((v) => v < 1)).toEqual([]);
      expect(s.audioPlayer.pauses).toBe(0);
    });
  });

  it('渐弱进行中试听：旧链不再降音量/暂停', async () => {
    await withFadeInProgress(async (s) => {
      await s.playback.playStandalone('standalone://preview');
      await vi.advanceTimersByTimeAsync(10_000);
      expect(s.playback.getState().status).toBe('playing');
      expect(s.audioPlayer.volumes.filter((v) => v < 1)).toEqual([]);
      expect(s.audioPlayer.pauses).toBe(0);
    });
  });

  it('试听也带锁屏元数据（A10）：playStandalone 透传 title/artist', async () => {
    const s = await setupWithGeneratedChapter();
    await s.playback.playStandalone('standalone://preview', { title: '试听 · 晓晓', artist: '示例' });
    expect(s.audioPlayer.loadedMeta.at(-1)).toEqual({ title: '试听 · 晓晓', artist: '示例' });
  });

  it('pause() 在途期间开播新章：旧链恢复播放且不覆盖状态（issue #28）', async () => {
    class DelayedPausePlayer extends FakeAudioPlayer {
      public pauseGate: (() => void) | null = null;
      override async pause(): Promise<void> {
        this.pauses += 1;
        await new Promise<void>((resolve) => { this.pauseGate = resolve; });
      }
    }
    const player = new DelayedPausePlayer();
    await withFadeInProgress(async (s) => {
      await vi.advanceTimersByTimeAsync(3_000); // 渐弱完成，pause() 被 gate 卡住
      expect(player.pauseGate).not.toBeNull();
      await s.playback.playChapter('p1', s.chapters[1].id); // 新章在 pause() 在途期间开播
      player.pauseGate?.(); // 放行旧链的 pause()
      await vi.advanceTimersByTimeAsync(10);
      expect(s.playback.getState().status).toBe('playing');
      // 首次播放 + 新章播放 + 旧链补发 play()
      expect(player.plays).toBeGreaterThanOrEqual(3);
    }, player);
  });

  it('minutes 到期暂停后睡眠状态清除（#37）', async () => {
    await withFadeInProgress(async (s) => {
      await vi.advanceTimersByTimeAsync(5_000); // 渐弱收尾
      expect(s.playback.getState().status).toBe('paused');
      expect(s.playback.getState().sleepMode).toBeNull();
      expect(s.playback.getState().sleepDeadline).toBeNull();
    });
  });

  it('播放中切换音色：从当前段优先合成并热切换续播新音色', async () => {
    const s = await setupWithGeneratedChapter();
    const played = await s.playback.playChapter('p1', s.chapters[0].id, 1);
    expect(played.ok).toBe(true);
    expect(s.playback.getState().segmentIndex).toBe(1);
    const loadedBefore = s.audioPlayer.loaded.length;

    await s.bindings.upsert({
      projectId: 'p1',
      targetType: 'narrator',
      targetId: null,
      voiceId: 'zh-CN-YunxiNeural',
      providerParamsJson: '{}',
    });
    await s.playback.handleBindingsChanged('p1');
    await new Promise((resolve) => setTimeout(resolve, 40));

    expect(s.audioPlayer.pauses).toBeGreaterThanOrEqual(1);
    expect(s.playback.getState().status).toBe('playing');
    expect(s.playback.getState().segmentIndex).toBe(1);
    expect(s.audioPlayer.loaded.length).toBeGreaterThan(loadedBefore);

    const jobs = await s.generationStore.listJobsByChapter('p1', s.chapters[0].id);
    const yunxiJob = jobs.find((j) => j.voiceId === 'zh-CN-YunxiNeural');
    expect(yunxiJob).toBeDefined();
    const yunxiSegments = await s.generationStore.listSegments(yunxiJob!.id);
    expect(s.audioPlayer.loaded.at(-1)).toBe(yunxiSegments[1].filePath);
  });

  it('切换音色后未生成章节不回退播旧音色，且预生成不被旧任务阻塞', async () => {
    const s = await setupWithGeneratedChapter();
    // 先用旧音色生成第二章
    await s.generation.startGeneration({ commandId: 'c-gen-ch2-old', projectId: 'p1', chapterId: s.chapters[1].id });
    await new Promise((resolve) => setTimeout(resolve, 30));

    // 切换到新音色（未播放态）
    await s.bindings.upsert({
      projectId: 'p1',
      targetType: 'narrator',
      targetId: null,
      voiceId: 'zh-CN-YunxiNeural',
      providerParamsJson: '{}',
    });
    await s.playback.handleBindingsChanged('p1');

    // 直接播第二章：不得静默播旧音色
    const playOld = await s.playback.playChapter('p1', s.chapters[1].id);
    expect(playOld.ok).toBe(false);
    if (!playOld.ok) {
      expect(playOld.error.code).toBe('invalid');
      expect(playOld.error.message).toContain('生成');
    }

    // 触发预生成：应为新音色入队第二章，不被旧 done 任务挡住
    await s.generation.pregenUpcomingChapters('p1', s.chapters[0].id);
    await new Promise((resolve) => setTimeout(resolve, 40));
    const jobsCh2 = await s.generationStore.listJobsByChapter('p1', s.chapters[1].id);
    expect(jobsCh2.some((j) => j.voiceId === 'zh-CN-YunxiNeural')).toBe(true);
  });

  it('断点续听按段 ordinal 定位，失败段被过滤后不错位', async () => {
    const s = await setupWithGeneratedChapter();
    const chapterId = s.chapters[0].id;
    const baseJob = await s.generationStore.getJob(s.started.value.jobId);
    const source = (await s.generationStore.listSegments(s.started.value.jobId))[0];
    const inputHash = await s.generation.resolveChapterInputHash('p1', chapterId);
    expect(baseJob).not.toBeNull();
    expect(inputHash).not.toBeNull();

    const segments = [0, 1, 2].map((ordinal) => ({
      ...source,
      id: `ordinal-seg-${ordinal}`,
      jobId: 'ordinal-job',
      ordinal,
      text: `第${ordinal}段`,
      textHash: `ordinal-hash-${ordinal}`,
      status: 'done' as const,
      filePath: source.filePath!,
      startOffset: ordinal * 100,
      endOffset: ordinal * 100 + 3,
      error: null,
    }));
    await s.generationStore.createJob(
      {
        ...baseJob!,
        id: 'ordinal-job',
        status: 'done',
        inputHash: inputHash!,
        totalSegments: 3,
        progress: 3,
        createdAt: Date.now() + 1000,
        updatedAt: Date.now() + 1000,
      },
      segments,
    );
    // createJob 会复制 segments，失败态需建任务后再改
    await s.generationStore.updateSegment(segments[0].id, { status: 'failed', error: '合成失败' });

    const played = await s.playback.playChapter('p1', chapterId, 0, 0, 2);
    expect(played.ok).toBe(true);
    // ordinal=2 在过滤掉失败段后位于队列下标 1；旧的下标语义会误播第 0 段
    expect(s.playback.getState().segmentIndex).toBe(1);
    expect(s.audioPlayer.loaded.at(-1)).toBe(segments[2].filePath);
  });
});

describe('issue #282：pause / resume 失败必须透出 Result', () => {
  class ThrowingAudioPlayer extends FakeAudioPlayer {
    public throwOnPause = false;
    public throwOnPlay = false;
    override async pause(): Promise<void> {
      if (this.throwOnPause) throw new Error('后台播放模块初始化失败');
      await super.pause();
    }
    override async play(): Promise<void> {
      if (this.throwOnPlay) throw new Error('Web 预览不支持播放');
      await super.play();
    }
  }

  it('pause() 成功：返回 ok 且状态进入 paused', async () => {
    const s = await setupWithGeneratedChapter();
    await s.playback.playChapter('p1', s.chapters[0].id);
    const paused = await s.playback.pause();
    expect(paused.ok).toBe(true);
    expect(s.playback.getState().status).toBe('paused');
  });

  it('pause() 播放器抛错：返回失败 Result、状态保持 playing（不误标暂停）', async () => {
    const player = new ThrowingAudioPlayer();
    const s = await setupWithGeneratedChapter(player);
    const played = await s.playback.playChapter('p1', s.chapters[0].id);
    expect(played.ok).toBe(true);
    player.throwOnPause = true;
    const paused = await s.playback.pause();
    expect(paused.ok).toBe(false);
    if (!paused.ok) {
      expect(paused.error.message).toContain('暂停失败');
      expect(paused.error.message).toContain('后台播放模块初始化失败');
    }
    // 失败不得改写状态：UI 按钮语义仍为「播放中」
    expect(s.playback.getState().status).toBe('playing');
  });

  it('resume() 播放器抛错：返回失败 Result、状态保持 paused', async () => {
    const player = new ThrowingAudioPlayer();
    const s = await setupWithGeneratedChapter(player);
    await s.playback.playChapter('p1', s.chapters[0].id);
    await s.playback.pause();
    player.throwOnPlay = true;
    const resumed = await s.playback.resume();
    expect(resumed.ok).toBe(false);
    if (!resumed.ok) {
      expect(resumed.error.message).toContain('继续播放失败');
      expect(resumed.error.message).toContain('Web 预览不支持播放');
    }
    expect(s.playback.getState().status).toBe('paused');
  });

  it('resume() 成功：返回 ok 且状态回到 playing', async () => {
    const s = await setupWithGeneratedChapter();
    await s.playback.playChapter('p1', s.chapters[0].id);
    await s.playback.pause();
    const resumed = await s.playback.resume();
    expect(resumed.ok).toBe(true);
    expect(s.playback.getState().status).toBe('playing');
  });
});

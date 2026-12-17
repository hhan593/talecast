import { assertJobStartable, buildSegmentPlan, buildVoiceSegmentPlan, checkChapterGenerationSize, computeJobInputHash, computeSegmentTextHash, parseProsodyJson } from '@/domain/jobs';
import { NARRATOR_VOICE_KEY, applyAttributionOverrides, buildDialogueCandidates, buildVoicePlanFingerprint, planVoiceSpans } from '@/domain/dialogue';
import { EDGE_AUDIO_FORMAT, EDGE_TTS_PROVIDER } from '@/domain/contracts';
import { DEFAULT_NARRATOR_VOICE_ID } from '@/domain/edge-voices';
import { resolveIdempotent, type Command } from '@/domain/commands';
import { segmentForTts } from '@/domain/segmenter';
import { sha256Text } from '@/domain/hash';
import type {
  AudioFileStore,
  BindingRepository,
  CharacterRepository,
  GenerationStore,
  LibraryRepository,
  ProjectRepository,
  ReceiptStore,
  RequestLogRepository,
  SettingsRepository,
  SourceFileStore,
  TtsGateway,
} from '@/domain/ports';
import type { BindingRecord, GenerationJobRecord, GenerationSegmentRecord } from '@/domain/types';
import { errError, errorMessage, errorText, ok, type Result } from '@/domain/result';

/**
 * 生成任务（docs/plan.md 4.1.5 / 5.3 生成流程）：
 * - input_hash 幂等：同输入的已完成任务直接复用；
 * - 段级幂等：done 段 + 音频文件存在 → 零请求复用（试听转正与失败重试共用此路径）；
 * - 失败只补缺失段：重试的 provider 请求数 = 缺失段数；
 * - 统一音频格式由 Edge 协议层锁定。
 */

const PROVIDER = EDGE_TTS_PROVIDER;

export interface GenerationDeps {
  /** 可选：LLM 段落级说话人归属（v0.13.0，测试可省略） */
  dialogueAttribution?: import('@/services/dialogue-attribution').DialogueAttributionService;
  projectRepository: ProjectRepository;
  libraryRepository: LibraryRepository;
  libraryQuery: import('@/services/library-query').LibraryQueryService;
  sourceFileStore: SourceFileStore;
  bindingRepository: BindingRepository;
  characterRepository: CharacterRepository;
  generationStore: GenerationStore;
  ttsGateway: TtsGateway;
  audioFileStore: AudioFileStore;
  requestLogRepository: RequestLogRepository;
  receiptStore: ReceiptStore;
  /** 可选：对话分声开关读取（缺省视为开启） */
  settingsRepository?: SettingsRepository;
}

interface PlannedSegment {
  ordinal: number;
  text: string;
  textHash: string;
  voiceId: string;
  providerParamsJson: string;
  /** 书级字符偏移：计划阶段固化，播放端不再靠 indexOf 反查（A13） */
  startOffset: number;
  endOffset: number;
}

export interface StartGenerationCommand extends Command {
  projectId: string;
  chapterId: string;
  /** 优先合成的起始段序号（音色热切换时从当前播放段开始，首段就绪即可续播） */
  startOrdinal?: number;
}

export interface GenerationProgress {
  jobId: string;
  /** 所属章节：目录行内状态点/迷你进度按 chapterId 对位（issue #130） */
  chapterId: string;
  status: GenerationJobRecord['status'];
  progress: number;
  totalSegments: number;
  error: string | null;
  segments: GenerationSegmentRecord[];
}

/** 合成参数归一（issue #41）：空参数对象转 undefined，两处合成调用共用 */
function prosodyOrNull(json: string): import('@/domain/jobs').TtsProsody | undefined {
  const prosody = parseProsodyJson(json);
  return Object.keys(prosody).length > 0 ? prosody : undefined;
}

/** 任务活动事件（issue #146）：预生成在服务后台跑，UI 只 watch 自己发起的任务——
 * 没有事件就无法让目录行反映后台任务。泵在每次受理/终态时广播。 */
export interface GenerationJobActivity {
  chapterId: string;
  jobId: string;
  status: 'running' | 'done' | 'failed';
}

export function createGenerationService(deps: GenerationDeps) {
  /** 取消标记：内存态（重启即清空，中断恢复走 markInterruptedJobsFailed） */
  const cancelledJobs = new Set<string>();

  // 预生成窗口（issue #142）：一次听书自动铺满后 10 章。服务级 FIFO + 单泵串行——
  // startGeneration 受理即返回，连发会 N 并发压 provider；串行后并发上限=预生成 1+手动 1
  const PREGEN_DEPTH = 10;
  const pregenQueue: { projectId: string; chapterId: string }[] = [];
  let pregenPumping = false;
  /** 预生成完成事件：串行泵用事件通知替代 250ms 轮询 DB（A16） */
  const pregenSettled = new Set<(event: { jobId: string; status: 'done' | 'failed' }) => void>();
  const jobActivityListeners = new Set<(event: GenerationJobActivity) => void>();
  const segmentDoneListeners = new Set<(event: { jobId: string; ordinal: number; filePath: string }) => void>();
  const emitJobActivity = (event: GenerationJobActivity): void => {
    for (const listener of jobActivityListeners) listener(event);
  };
  const emitPregenSettled = (event: { jobId: string; status: 'done' | 'failed' }): void => {
    for (const listener of pregenSettled) listener(event);
  };
  const emitSegmentDone = (jobId: string, ordinal: number, filePath: string): void => {
    for (const listener of segmentDoneListeners) listener({ jobId, ordinal, filePath });
  };
  const pumpPregen = async (): Promise<void> => {
    if (pregenPumping) return;
    pregenPumping = true;
    try {
      for (;;) {
        const head = pregenQueue.shift();
        if (!head) break;
        const result = await api.startGeneration({
          commandId: `pregen-${head.chapterId}-${Date.now()}`,
          projectId: head.projectId,
          chapterId: head.chapterId,
        });
        if (result.ok) {
          // 受理 ≠ 完成：等本章落终态再铺下一章，保证 provider 串行。
          // 先订阅再查状态，避免任务瞬间完成时事件先于订阅到达（A16：事件替代 250ms 轮询）。
          emitJobActivity({ chapterId: head.chapterId, jobId: result.value.jobId, status: 'running' });
          let resolveSettled: ((status: 'done' | 'failed') => void) | null = null;
          const settled = new Promise<'done' | 'failed'>((resolve) => {
            resolveSettled = resolve;
          });
          const jobId = result.value.jobId;
          const onSettled = (event: { jobId: string; status: 'done' | 'failed' }): void => {
            if (event.jobId === jobId) resolveSettled?.(event.status);
          };
          pregenSettled.add(onSettled);
          try {
            const job = await deps.generationStore.getJob(jobId);
            const status: 'done' | 'failed' =
              job && (job.status === 'done' || job.status === 'failed')
                ? job.status
                : await settled;
            emitJobActivity({ chapterId: head.chapterId, jobId, status });
          } finally {
            pregenSettled.delete(onSettled);
          }
        }
      }
    } finally {
      pregenPumping = false;
    }
  };

  async function loadChapterText(projectId: string, chapterId: string) {
    const slice = await deps.libraryQuery.readChapterSlice(projectId, chapterId);
    return slice;
  }

  /** 试听首段有意义文本的最小长度（太短的段多是章名行，试听体验差；转正语义不受影响） */
  const PREVIEW_MIN_CHARS = 40;

  /**
   * 章节计划（v0.9.0）：对话分声开启时按引号归属拆 voice span 再分段；
   * startGeneration 与 previewSegment 共用，保证试听与生成的段哈希一致（转正零冲突）。
   */
  async function planChapterSegments(
    projectId: string,
    chapterId: string,
    chapterText: string,
    chapterStartOffset: number,
    binding: BindingRecord,
  ): Promise<{ plan: PlannedSegment[]; voicePlanJson?: string }> {
    const voiceId = binding.voiceId;
    const providerParamsJson = binding.providerParamsJson || '{}';
    const withOffsets = (plan: Omit<PlannedSegment, 'startOffset' | 'endOffset'>[]): PlannedSegment[] => {
      let cursor = 0;
      return plan.map((segment) => {
        const found = chapterText.indexOf(segment.text, cursor);
        const start = found === -1 ? cursor : found;
        cursor = found === -1 ? cursor : found + segment.text.length;
        return {
          ...segment,
          startOffset: chapterStartOffset + start,
          endOffset: chapterStartOffset + start + segment.text.length,
        };
      });
    };
    const dialogueEnabled =
      (await deps.settingsRepository?.get(`dialogue-voices:${projectId}`)) !== 'off';
    if (!dialogueEnabled) {
      return {
        plan: withOffsets(
          buildSegmentPlan(
            chapterText,
            { voiceId, provider: PROVIDER, providerParamsJson },
            segmentForTts,
          ).map((segment) => ({ ...segment, voiceId, providerParamsJson })),
        ),
      };
    }
    const characters = await deps.characterRepository.list(projectId);
    const bindings = await deps.bindingRepository.list(projectId);
    const candidates = buildDialogueCandidates(characters, bindings);
    let spans = planVoiceSpans(chapterText, candidates);
    // LLM 段落级归属（v0.13.0 可选）：启发式之上的补充覆盖；失败/未配置静默回退
    const llmAttributionOn = (await deps.settingsRepository?.get('llm-attribute-dialogue')) === 'on';
    if (llmAttributionOn && deps.dialogueAttribution) {
      try {
        const overrides = await deps.dialogueAttribution.attributeChapter(projectId, chapterId, chapterText);
        if (overrides.ok && overrides.value.length > 0) {
          spans = applyAttributionOverrides(spans, chapterText, overrides.value);
        }
      } catch {
        // 归属失败不影响生成（回退启发式）
      }
    }
    const voiceByKey = new Map([
      [NARRATOR_VOICE_KEY, { voiceId, providerParamsJson, revision: binding.revision }],
    ]);
    for (const record of bindings) {
      if (record.targetType !== 'character' || record.targetId === null) continue;
      const character = characters.find((c) => c.id === record.targetId);
      if (!character) continue;
      voiceByKey.set(record.targetId, {
        voiceId: record.voiceId,
        providerParamsJson: record.providerParamsJson || '{}',
        revision: record.revision,
      });
    }
    const voicePlan = buildVoiceSegmentPlan(spans, segmentForTts);
    const plan = withOffsets(voicePlan.map((segment) => {
      const voice = voiceByKey.get(segment.voiceKey) ?? voiceByKey.get(NARRATOR_VOICE_KEY)!;
      return {
        ordinal: segment.ordinal,
        text: segment.text,
        textHash: computeSegmentTextHash({
          segmentText: segment.text,
          voiceId: voice.voiceId,
          provider: PROVIDER,
          providerParamsJson: voice.providerParamsJson,
        }),
        voiceId: voice.voiceId,
        providerParamsJson: voice.providerParamsJson,
      };
    }));
    // 指纹只含实际用到的音色：任一相关绑定 revision 变化 → input_hash 变化
    const usedKeys = new Set(voicePlan.map((segment) => segment.voiceKey));
    const voicePlanJson = buildVoicePlanFingerprint(
      [...voiceByKey.entries()]
        .filter(([key]) => usedKeys.has(key))
        .map(([key, voice]) => ({
          key,
          voiceId: voice.voiceId,
          providerParamsJson: voice.providerParamsJson,
          revision: voice.revision,
        })),
    );
    return { plan, voicePlanJson };
  }

  async function runJobSegments(jobId: string, startOrdinal = 0): Promise<void> {
    try {
      await runJobSegmentsInner(jobId, startOrdinal);
    } finally {
      // 终态通知预生成泵：多读一次任务，换掉整段生成期间的 250ms 轮询
      const finished = await deps.generationStore.getJob(jobId);
      emitPregenSettled({ jobId, status: finished?.status === 'done' ? 'done' : 'failed' });
    }
  }

  async function runJobSegmentsInner(jobId: string, startOrdinal = 0): Promise<void> {
    const job = await deps.generationStore.getJob(jobId);
    if (!job) return;
    const segments = await deps.generationStore.listSegments(jobId);
    await deps.generationStore.updateJob(jobId, { status: 'running' });

    const pivot = Math.min(Math.max(startOrdinal, 0), segments.length);
    const orderedSegments =
      pivot > 0 ? [...segments.slice(pivot), ...segments.slice(0, pivot)] : segments;

    let progress = job.progress;
    const cancelMessage = () =>
      errorText('jobCancelledPartial', { progress: String(progress), total: String(job.totalSegments) });
    for (const segment of orderedSegments) {
      if (segment.status === 'done') continue;
      if (cancelledJobs.has(jobId)) {
        await deps.generationStore.updateJob(jobId, { status: 'failed', error: cancelMessage() });
        emitJobActivity({ chapterId: job.chapterId, jobId, status: 'failed' });
        return;
      }
      await deps.generationStore.updateSegment(segment.id, { status: 'generating', error: null });
      try {
        // 段级音色（v0.9.0 对话分声）：null = 旧单声任务回落 job.voiceId
        const voiceId = segment.voiceId ?? job.voiceId;
        // 段级合成参数（v0.13.0）：角色绑定的语速/音调/音量真正落地
        const synthesizeInput = {
          text: segment.text,
          voiceId,
          prosody: prosodyOrNull(segment.providerParamsJson ?? '{}'),
        };
        let audio: Uint8Array;
        let words: import('@/domain/ports').WordTimelineItem[] = [];
        if (deps.ttsGateway.synthesizeWithTimeline) {
          const result = await deps.ttsGateway.synthesizeWithTimeline(synthesizeInput);
          audio = result.audio;
          words = result.words;
        } else {
          audio = await deps.ttsGateway.synthesize(synthesizeInput);
        }
        const cancelledNow = cancelledJobs.has(jobId);
        // 取消时已产出的音频仍落盘为缓存，不浪费本次请求
        const filePath = await deps.audioFileStore.write(segment.textHash, audio);
        // 词级时间线落盘（v0.13.0 卡拉OK）：伴生 JSON，播放端按进度对齐
        if (words.length > 0 && deps.audioFileStore.writeText) {
          try {
            await deps.audioFileStore.writeText(
              filePath,
              JSON.stringify({ segmentText: segment.text, words }),
            );
          } catch {
            // 时间线失败不影响音频
          }
        }
        await deps.generationStore.updateSegment(segment.id, { status: 'done', filePath, error: null });
        emitSegmentDone(jobId, segment.ordinal, filePath);
        if (!cancelledNow) {
          await deps.requestLogRepository.log('tts', true, segment.textHash.slice(0, 16));
        }
        progress += 1;
        await deps.generationStore.updateJob(jobId, { progress });
        if (cancelledNow) {
          await deps.generationStore.updateJob(jobId, { status: 'failed', error: cancelMessage() });
          emitJobActivity({ chapterId: job.chapterId, jobId, status: 'failed' });
          return;
        }
      } catch (error) {
        const message = errorMessage(error);
        await deps.requestLogRepository.log('tts', false, message.slice(0, 200));
        await deps.generationStore.updateSegment(segment.id, { status: 'failed', error: message });
        await deps.generationStore.updateJob(jobId, {
          status: 'failed',
          error: errorText('segmentFailedPartial', {
            ordinal: String(segment.ordinal + 1),
            reason: message,
            progress: String(progress),
            total: String(job.totalSegments),
          }),
        });
        emitJobActivity({ chapterId: job.chapterId, jobId, status: 'failed' });
        return;
      }
    }
    await deps.generationStore.updateJob(jobId, { status: 'done', error: null });
    emitJobActivity({ chapterId: job.chapterId, jobId, status: 'done' });
  }

  /**
   * 首次使用的兜底：没有旁白绑定时自动绑定默认中文音色。
   * 目的：只听旁白不需要先做 LLM 角色抽取或手工配置；默认值可在角色中心随时更换。
   */
  async function resolveNarratorBinding(projectId: string): Promise<BindingRecord> {
    const existing = await deps.bindingRepository.getForTarget(projectId, 'narrator', null);
    if (existing) return existing;
    return deps.bindingRepository.upsert({
      projectId,
      targetType: 'narrator',
      targetId: null,
      voiceId: DEFAULT_NARRATOR_VOICE_ID,
      providerParamsJson: '{}',
    });
  }

  async function prepareChapterPlan(projectId: string, chapterId: string) {
    const loaded = await loadChapterText(projectId, chapterId);
    if (!loaded) return null;
    const { chapterText } = loaded;
    const binding = await resolveNarratorBinding(projectId);
    const voiceId = binding.voiceId;
    const providerParamsJson = binding.providerParamsJson || '{}';
    const { plan, voicePlanJson } = await planChapterSegments(projectId, chapterId, chapterText, loaded.chapter.startOffset, binding);
    const inputHash = computeJobInputHash({
      chapterTextSha256: sha256Text(chapterText),
      bindingRevision: binding.revision,
      voiceId,
      provider: PROVIDER,
      providerParamsJson,
      audioFormat: EDGE_AUDIO_FORMAT,
      voicePlanJson,
    });
    return { chapterText, binding, voiceId, providerParamsJson, plan, inputHash };
  }

  const api = {
    /**
     * 发起整章生成：前置检查 → input_hash 幂等 → 建任务与段 → 后台跑段循环。
     * 返回即任务已建；进度经 getProgress 轮询。
     */
    async startGeneration(command: StartGenerationCommand): Promise<Result<{ jobId: string; totalSegments: number; reusedSegments: number }>> {
      const receipt = await deps.receiptStore.get<{ jobId: string; totalSegments: number; reusedSegments: number }>(command.commandId);
      return resolveIdempotent(receipt, async () => {
        const loaded = await loadChapterText(command.projectId, command.chapterId);
        if (!loaded) return errError('chapterOrSourceMissing');
        const { chapterText } = loaded;

        if (!checkChapterGenerationSize(chapterText.length)) {
          return errError('chapterTooLarge', { size: String(chapterText.length) });
        }

        const activeJob = await deps.generationStore.getActiveJobByChapter(command.projectId, command.chapterId);
        const guardError = assertJobStartable({
          chapterExists: true,
          hasVoiceBinding: true,
          activeJobExists: activeJob !== null && !cancelledJobs.has(activeJob.id),
        });
        if (guardError) return errError(guardError);

        const prepared = await prepareChapterPlan(command.projectId, command.chapterId);
        if (!prepared) return errError('chapterOrSourceMissing');
        const { binding, voiceId, plan, inputHash } = prepared;

        // input_hash 幂等：同输入的已完成任务直接复用，不重新请求
        const existing = await deps.generationStore.findByInputHash(command.projectId, inputHash);
        if (existing && existing.status === 'done') {
          return ok({ jobId: existing.id, totalSegments: existing.totalSegments, reusedSegments: existing.totalSegments });
        }

        // 并发窗口缩窄（issue #40）：createJob 前再查一次 input_hash——
        // 双击/手动与预生成并发时，先到者已建任务则复用
        const raced = await deps.generationStore.findByInputHash(command.projectId, inputHash);
        if (raced && (raced.status === 'pending' || raced.status === 'running' || raced.status === 'done')) {
          return ok({ jobId: raced.id, totalSegments: raced.totalSegments, reusedSegments: raced.progress });
        }
        const now = Date.now();
        const jobId = command.commandId; // 命令 id 即任务 id：重复提交天然幂等
        const existences = await Promise.all(plan.map((s) => deps.audioFileStore.exists(s.textHash)));
        let reusedSegments = 0;
        const segments: GenerationSegmentRecord[] = plan.map((segment, i) => {
          const audioExists = existences[i];
          if (audioExists) reusedSegments += 1;
          return {
            id: `seg-${jobId}-${segment.ordinal}`,
            jobId,
            ordinal: segment.ordinal,
            text: segment.text,
            textHash: segment.textHash,
            status: audioExists ? 'done' : 'pending',
            filePath: audioExists ? deps.audioFileStore.pathFor(segment.textHash) : null,
            error: null,
            updatedAt: now,
            voiceId: segment.voiceId,
            providerParamsJson: segment.providerParamsJson,
            startOffset: segment.startOffset,
            endOffset: segment.endOffset,
          };
        });
        const job: GenerationJobRecord = {
          id: jobId,
          projectId: command.projectId,
          chapterId: command.chapterId,
          status: 'pending',
          provider: PROVIDER,
          inputHash,
          voiceId,
          bindingRevision: binding!.revision,
          totalSegments: plan.length,
          progress: reusedSegments,
          error: null,
          createdAt: now,
          updatedAt: now,
        };
        await deps.generationStore.createJob(job, segments);
        void runJobSegments(jobId, command.startOrdinal ?? 0);
        return ok({ jobId, totalSegments: plan.length, reusedSegments });
      });
    },

    /** 计算章节在当前生效绑定下的输入哈希（供播放与预生成校验音色一致性） */
    async resolveChapterInputHash(projectId: string, chapterId: string): Promise<string | null> {
      const prepared = await prepareChapterPlan(projectId, chapterId);
      return prepared ? prepared.inputHash : null;
    },

    /**
     * 音色切换：只取消「当前播放章 + 预生成队列内同书任务」，不误杀全书其他章节。
     * 被取消任务标 failed 但 UI 的重试入口会被 inputHash 校验挡住（见 retryGeneration）。
     */
    async cancelProjectActiveJobs(projectId: string, chapterId?: string): Promise<void> {
      const affected = new Set<string>();
      for (let i = pregenQueue.length - 1; i >= 0; i--) {
        if (pregenQueue[i].projectId === projectId) {
          affected.add(pregenQueue[i].chapterId);
          pregenQueue.splice(i, 1);
        }
      }
      if (chapterId) affected.add(chapterId);
      for (const targetChapterId of affected) {
        const active = await deps.generationStore.getActiveJobByChapter(projectId, targetChapterId);
        if (active) {
          cancelledJobs.add(active.id);
          const cancellation = errError('voiceSwitchedCancelled');
          const message = cancellation.ok ? '' : cancellation.error.message;
          await deps.generationStore.updateJob(active.id, { status: 'failed', error: message });
        }
      }
    },

    /** 等待指定任务某段就绪（音色热切换或边生成边播时使用） */
    async waitForSegmentReady(jobId: string, ordinal: number, timeoutMs = 30000): Promise<string | null> {
      const checkExisting = async (): Promise<{ path: string | null; terminal: boolean }> => {
        const job = await deps.generationStore.getJob(jobId);
        if (!job) return { path: null, terminal: true };
        const segments = await deps.generationStore.listSegments(jobId);
        const target = segments.find((s) => s.ordinal === ordinal);
        if (target?.status === 'done' && target.filePath) return { path: target.filePath, terminal: true };
        if (target?.status === 'failed' || job.status === 'failed' || job.status === 'done') {
          return { path: null, terminal: true };
        }
        return { path: null, terminal: false };
      };

      const initial = await checkExisting();
      if (initial.terminal) return initial.path;

      return new Promise<string | null>((resolve) => {
        let settled = false;
        const finish = (path: string | null) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          unsubSegment();
          unsubJob();
          resolve(path);
        };
        const unsubSegment = (() => {
          const listener = (event: { jobId: string; ordinal: number; filePath: string }) => {
            if (event.jobId === jobId && event.ordinal === ordinal) finish(event.filePath);
          };
          segmentDoneListeners.add(listener);
          return () => segmentDoneListeners.delete(listener);
        })();
        const unsubJob = (() => {
          const listener = (event: GenerationJobActivity) => {
            if (event.jobId === jobId && (event.status === 'done' || event.status === 'failed')) {
              void checkExisting().then((res) => finish(res.path));
            }
          };
          jobActivityListeners.add(listener);
          return () => jobActivityListeners.delete(listener);
        })();
        const timer = setTimeout(() => {
          void checkExisting().then((res) => finish(res.path));
        }, timeoutMs);
      });
    },

    /**
     * 预生成后续章节（issue #142，替代 v0.8.0 单章版）：播放某章成功后，从下一章起
     * 向后扫 PREGEN_DEPTH 章，无任务（任意状态）的入队串行生成。队列去重防重复触发；
     * 开关 settings `auto-pregen-next` = 'false'（遗留）/ 'off'（设置页，issue #99）
     * 关闭（默认开）；后台增强，失败静默。
     */
    async pregenUpcomingChapters(projectId: string, currentChapterId: string): Promise<void> {
      try {
        const enabled = await deps.settingsRepository?.get('auto-pregen-next');
        if (enabled === 'false' || enabled === 'off') return;
        const chapters = await deps.libraryRepository.listChapters(projectId);
        const index = chapters.findIndex((c) => c.id === currentChapterId);
        for (const next of chapters.slice(index + 1, index + 1 + PREGEN_DEPTH)) {
          const jobs = await deps.generationStore.listJobsByChapter(projectId, next.id);
          if (pregenQueue.some((q) => q.chapterId === next.id)) continue;
          // 无历史任务（首次预生成最常见路径）：无需算整章计划与 inputHash，直接入队
          if (jobs.length === 0) {
            pregenQueue.push({ projectId, chapterId: next.id });
            continue;
          }
          // 有任务时才比对新输入的 hash：旧音色任务不应挡住新音色下的预生成
          const currentHash = await api.resolveChapterInputHash(projectId, next.id);
          if (
            jobs.some(
              (j) =>
                (currentHash === null || j.inputHash === currentHash) &&
                (j.status === 'done' || j.status === 'running' || j.status === 'pending'),
            )
          ) {
            continue;
          }
          pregenQueue.push({ projectId, chapterId: next.id });
        }
        void pumpPregen();
      } catch {
        // 预生成失败静默：连播侧已有"下一章未生成即停"兜底
      }
    },

    /** 订阅任务活动（issue #146）：目录行据此实时反映后台预生成任务；返回退订函数 */
    onJobActivity(listener: (event: GenerationJobActivity) => void): () => void {
      jobActivityListeners.add(listener);
      return () => jobActivityListeners.delete(listener);
    },

    /** 重试：只请求缺失/失败段（done 段直接跳过）——provider 请求数 = 缺失段数 */
    async retryGeneration(command: { projectId: string; jobId: string }): Promise<Result<{ jobId: string }>> {
      const job = await deps.generationStore.getJob(command.jobId);
      if (!job || job.projectId !== command.projectId) return errError('jobMissing');
      if (job.status === 'running' || job.status === 'pending') {
        return errError('jobRunning');
      }
      // 过期任务（换音色/改参数后被取消）不得复活：用旧段上的 voiceId 合成只会产出播放选不中的孤儿音频
      const prepared = await prepareChapterPlan(command.projectId, job.chapterId);
      const currentHash = prepared ? prepared.inputHash : null;
      if (currentHash === null || currentHash !== job.inputHash) {
        return errError('staleGeneration');
      }
      cancelledJobs.delete(job.id);
      await deps.generationStore.updateJob(job.id, { status: 'pending', error: null });
      void runJobSegments(job.id);
      return ok({ jobId: job.id });
    },

    /** 取消进行中的任务：已完成段保留为缓存（未落盘的合成结果也不浪费），重试续跑 */
    async cancelGeneration(command: { projectId: string; jobId: string }): Promise<Result<null>> {
      const job = await deps.generationStore.getJob(command.jobId);
      if (!job || job.projectId !== command.projectId) return errError('jobMissing');
      if (job.status !== 'running' && job.status !== 'pending') {
        return errError('jobFinished');
      }
      cancelledJobs.add(job.id);
      return ok(null);
    },

    /** 单段试听：不建任务；音频按 text_hash 落盘，生成时自动转正 */
    async previewSegment(command: { projectId: string; chapterId: string }): Promise<Result<{ filePath: string; textHash: string; cached: boolean }>> {
      const loaded = await loadChapterText(command.projectId, command.chapterId);
      if (!loaded) return errError('chapterOrSourceMissing');
      const binding = await resolveNarratorBinding(command.projectId);
      const chapterText = loaded.chapterText;
      if (chapterText.length === 0) return errError('chapterEmpty');
      // 试听与生成共用同一计划（v0.9.0）：段哈希一致 → 试听文件生成时零请求转正
      const { plan } = await planChapterSegments(command.projectId, command.chapterId, chapterText, loaded.chapter.startOffset, binding);
      if (plan.length === 0) return errError('chapterEmpty');
      const first = plan.find((segment) => segment.text.length >= PREVIEW_MIN_CHARS) ?? plan[0];
      const existingPath = deps.audioFileStore.pathFor(first.textHash);
      if (await deps.audioFileStore.exists(first.textHash)) {
        return ok({ filePath: existingPath, textHash: first.textHash, cached: true });
      }
      try {
        const synthesizeInput = {
          text: first.text,
          voiceId: first.voiceId,
          prosody: prosodyOrNull(first.providerParamsJson ?? '{}'),
        };
        let audio: Uint8Array;
        let words: import('@/domain/ports').WordTimelineItem[] = [];
        if (deps.ttsGateway.synthesizeWithTimeline) {
          const result = await deps.ttsGateway.synthesizeWithTimeline(synthesizeInput);
          audio = result.audio;
          words = result.words;
        } else {
          audio = await deps.ttsGateway.synthesize(synthesizeInput);
        }
        const filePath = await deps.audioFileStore.write(first.textHash, audio);
        // 试听转正后必须带时间线，否则恰好第一段卡拉OK高亮永久失效（A9）
        if (words.length > 0 && deps.audioFileStore.writeText) {
          try {
            await deps.audioFileStore.writeText(filePath, JSON.stringify({ segmentText: first.text, words }));
          } catch {
            // 时间线失败不影响音频
          }
        }
        await deps.requestLogRepository.log('tts', true, first.textHash.slice(0, 16));
        return ok({ filePath, textHash: first.textHash, cached: false });
      } catch (error) {
        const message = errorMessage(error);
        await deps.requestLogRepository.log('tts', false, message.slice(0, 200));
        return errError('previewFailed', { reason: message });
      }
    },

    /**
     * 音色试听（issue #132）：固定样例文本直接合成指定音色，不读任何绑定——
     * 修复「盲选→生成→听→再改」赌博循环；文件按 声音维度的 text_hash 内容寻址缓存，
     * 同一音色第二次试听零请求。
     */
    async previewVoiceSample(command: { voiceId: string }): Promise<Result<{ filePath: string }>> {
      const sampleText = '你好，这里是 TaleCast 音色试听。用一段熟悉的句子，听听它讲你的故事。';
      const textHash = sha256Text(`voice-sample:${command.voiceId}`);
      const existingPath = deps.audioFileStore.pathFor(textHash);
      if (await deps.audioFileStore.exists(textHash)) return ok({ filePath: existingPath });
      try {
        const audio = await deps.ttsGateway.synthesize({ text: sampleText, voiceId: command.voiceId });
        const filePath = await deps.audioFileStore.write(textHash, audio);
        await deps.requestLogRepository.log('tts', true, textHash.slice(0, 16));
        return ok({ filePath });
      } catch (error) {
        const message = errorMessage(error);
        await deps.requestLogRepository.log('tts', false, message.slice(0, 200));
        return errError('previewFailed', { reason: message });
      }
    },

    async getProgress(jobId: string): Promise<GenerationProgress | null> {
      const job = await deps.generationStore.getJob(jobId);
      if (!job) return null;
      const segments = await deps.generationStore.listSegments(jobId);
      return {
        jobId: job.id,
        chapterId: job.chapterId,
        status: job.status,
        progress: job.progress,
        totalSegments: job.totalSegments,
        error: job.error,
        segments,
      };
    },

    async listJobsByChapter(projectId: string, chapterId: string): Promise<GenerationJobRecord[]> {
      return deps.generationStore.listJobsByChapter(projectId, chapterId);
    },

    /** 应用启动恢复：中断任务标记失败，保留已完成段供重试 */
    async recoverInterrupted(): Promise<number> {
      return deps.generationStore.markInterruptedJobsFailed();
    },
  };
  return api;
}

export type GenerationService = ReturnType<typeof createGenerationService>;

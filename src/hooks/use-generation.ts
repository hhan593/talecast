import { useCallback, useEffect, useRef, useState } from 'react';

import { useServices } from '@/container';
import { type Result } from '@/domain/result';
import type { GenerationProgress } from '@/services/generation';

export function useGeneration(projectId: string) {
  const services = useServices();
  const [progress, setProgress] = useState<GenerationProgress | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const activeJobRef = useRef<string | null>(null);

  const stopPolling = useCallback(() => {
    activeJobRef.current = null;
    if (timer.current) {
      clearInterval(timer.current);
      timer.current = null;
    }
  }, []);

  useEffect(() => stopPolling, [stopPolling]);

  const poll = useCallback(
    async (jobId: string) => {
      const p = await services.generation.getProgress(jobId);
      // 切到新任务后，上一任务的在途轮询可能晚到；不能覆盖当前任务，也不能停掉当前定时器
      if (activeJobRef.current !== jobId) return;
      if (p) {
        setProgress((prev) =>
          prev &&
          prev.jobId === p.jobId &&
          prev.status === p.status &&
          prev.progress === p.progress &&
          prev.totalSegments === p.totalSegments &&
          prev.error === p.error
            ? prev
            : p,
        );
      }
      if (p && (p.status === 'done' || p.status === 'failed')) stopPolling();
    },
    [services, stopPolling],
  );

  const watch = useCallback(
    (jobId: string) => {
      stopPolling();
      activeJobRef.current = jobId;
      // 切章/重试时先清空进度，避免新任务首个响应到达前 UI 仍显示旧任务状态
      setProgress(null);
      void poll(jobId);
      timer.current = setInterval(() => void poll(jobId), 800);
    },
    [poll, stopPolling],
  );

  /** busy/error 脚手架收口：三份 try/finally 样板合一（M-2） */
  const runGuarded = useCallback(
    async <T,>(action: () => Promise<Result<T>>, onOk?: (value: T) => void): Promise<Result<T>> => {
      setBusy(true);
      setError(null);
      try {
        const result = await action();
        if (!result.ok) setError(result.error.message);
        else onOk?.(result.value);
        return result;
      } finally {
        setBusy(false);
      }
    },
    [],
  );

  const start = useCallback(
    (chapterId: string) =>
      runGuarded(async () => {
        const result = await services.generation.startGeneration({
          commandId: services.newCommandId(),
          projectId,
          chapterId,
        });
        if (result.ok) watch(result.value.jobId);
        return result;
      }),
    [projectId, runGuarded, services, watch],
  );

  const retry = useCallback(
    (jobId: string) =>
      runGuarded(async () => {
        const result = await services.generation.retryGeneration({ projectId, jobId });
        if (result.ok) watch(jobId);
        return result;
      }),
    [projectId, runGuarded, services, watch],
  );

  const cancel = useCallback(
    (jobId: string) => runGuarded(() => services.generation.cancelGeneration({ projectId, jobId })),
    [projectId, runGuarded, services],
  );

  const exportChapter = useCallback(
    async (chapterId: string) => {
      setBusy(true);
      setError(null);
      try {
        const result = await services.export.exportChapter({
          commandId: services.newCommandId(),
          projectId,
          chapterId,
        });
        if (!result.ok) {
          setError(result.error.message);
          return result;
        }
        await services.export.share(result.value.uri);
        return result;
      } finally {
        setBusy(false);
      }
    },
    [projectId, services],
  );

  const preview = useCallback(
    (chapterId: string, meta?: { title?: string; artist?: string }) =>
      // 试听统一走全局播放服务（独占音频设备，避免与整章播放叠音）
      runGuarded(async () => {
        const result = await services.generation.previewSegment({ projectId, chapterId });
        if (result.ok) await services.playback.playStandalone(result.value.filePath, meta);
        return result;
      }),
    [projectId, runGuarded, services],
  );

  /** 音色试听（issue #132）：不依赖绑定直接合成样例，播完自动清预览态供波形动画复位 */
  const [previewingVoiceId, setPreviewingVoiceId] = useState<string | null>(null);
  const previewVoice = useCallback(
    (voiceId: string, meta?: { title?: string; artist?: string }) =>
      runGuarded(async () => {
        setPreviewingVoiceId(voiceId);
        const result = await services.generation.previewVoiceSample({ voiceId });
        if (result.ok) await services.playback.playStandalone(result.value.filePath, meta);
        return result;
      }).finally(() => setPreviewingVoiceId((current) => (current === voiceId ? null : current))),
    [runGuarded, services],
  );

  return {
    progress,
    busy,
    error,
    start,
    retry,
    cancel,
    exportChapter,
    preview,
    previewVoice,
    previewingVoiceId,
    /** 后台任务事件订阅（issue #146）：目录行据此显示「预生成中」与后台完成的状态点 */
    onJobActivity: services.generation.onJobActivity,
    stopPreview: () => services.playback.stop(),
  };
}

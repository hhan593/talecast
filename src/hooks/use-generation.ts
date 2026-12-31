import { useCallback, useEffect, useRef, useState } from 'react';

import { useServices } from '@/container';
import { err, errorMessage, type Result } from '@/domain/result';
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
      } catch (error) {
        // issue #292：服务抛错时错误状态必须可见，不能只靠 finally 复位 busy
        const message = errorMessage(error);
        setError(message);
        return err('unknown', message);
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
        // issue #272：分享是第二步，失败不能丢——否则调用方拿到 ok:true 以为导出成功
        const shared = await services.export.share(result.value.uri);
        if (!shared.ok) {
          setError(shared.error.message);
          return shared;
        }
        return result;
      } catch (error) {
        // issue #292：同 runGuarded——导出/分享抛错也要落错误态
        const message = errorMessage(error);
        setError(message);
        return err('unknown', message);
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
        if (result.ok) {
          // issue #272：合成功但起播失败（Web / 播放器占用）必须不是 ok
          const played = await services.playback.playStandalone(result.value.filePath, meta);
          if (!played.ok) {
            setError(played.error.message);
            return played;
          }
        }
        return result;
      }),
    [projectId, runGuarded, services],
  );

  /** 音色试听（issue #132）：不依赖绑定直接合成样例，播完自动清预览态供波形动画复位 */
  const [previewingVoiceId, setPreviewingVoiceId] = useState<string | null>(null);
  // issue #306：试听态必须持续到播放结束——playStandalone 返回时只是起播，不再用 .finally 立即清除
  useEffect(() => {
    if (previewingVoiceId === null) return;
    const unsubscribe = services.playback.subscribe((state) => {
      const ended = state.status === 'done' || state.status === 'idle';
      const chapterPlayback =
        state.projectId !== null && (state.status === 'playing' || state.status === 'waiting');
      if (ended || chapterPlayback) {
        setPreviewingVoiceId((current) => (current === previewingVoiceId ? null : current));
      }
    });
    return unsubscribe;
  }, [previewingVoiceId, services]);

  const previewVoice = useCallback(
    (voiceId: string, meta?: { title?: string; artist?: string }) =>
      runGuarded(async () => {
        setPreviewingVoiceId(voiceId);
        const result = await services.generation.previewVoiceSample({ voiceId });
        if (result.ok) {
          // issue #272：同 preview，起播失败透出
          const played = await services.playback.playStandalone(result.value.filePath, meta);
          if (!played.ok) {
            setError(played.error.message);
            // issue #306：起播失败立即复位试听态（此时不会有播放结束的回调）
            setPreviewingVoiceId((current) => (current === voiceId ? null : current));
            return played;
          }
          return result;
        }
        // issue #306：合成失败也没有播放链，立即复位
        setPreviewingVoiceId((current) => (current === voiceId ? null : current));
        return result;
      }),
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

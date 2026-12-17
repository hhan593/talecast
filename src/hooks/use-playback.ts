import { useCallback, useEffect, useState } from 'react';

import { useServices } from '@/container';
import type { PlaybackState } from '@/services/playback';

export function usePlayback(projectId: string) {
  const services = useServices();
  const [state, setState] = useState<PlaybackState>(services.playback.getState());
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const unsubscribe = services.playback.subscribe((next) => setState(next));
    setState(services.playback.getState());
    return unsubscribe;
  }, [services]);

  const playChapter = useCallback(
    async (chapterId: string, startSegmentIndex = 0, startOffsetMs = 0) => {
      const result = await services.playback.playChapter(projectId, chapterId, startSegmentIndex, startOffsetMs);
      if (!result.ok) setError(result.error.message);
      else setError(null);
      return result;
    },
    [projectId, services],
  );

  /** 断点续听：按持久化段 ordinal 起播（失败段过滤后队列下标会偏移） */
  const playChapterFromOrdinal = useCallback(
    async (chapterId: string, ordinal: number, offsetMs = 0) => {
      const result = await services.playback.playChapter(projectId, chapterId, 0, offsetMs, ordinal);
      if (!result.ok) setError(result.error.message);
      else setError(null);
      return result;
    },
    [projectId, services],
  );

  const pause = useCallback(async () => services.playback.pause(), [services]);
  const resume = useCallback(async () => services.playback.resume(), [services]);
  const seekToSegment = useCallback(
    async (index: number, offsetMs = 0) => {
      const result = await services.playback.seekToSegment(index, offsetMs);
      if (!result.ok) setError(result.error.message);
      return result;
    },
    [services],
  );
  /** 收听进度条定位（A11）：章内字符偏移 → 段下标 + 段内毫秒 */
  const seekToChapterOffset = useCallback(
    async (chapterId: string, offset: number) => {
      const result = await services.playback.seekToChapterOffset(projectId, chapterId, offset);
      if (!result.ok) setError(result.error.message);
      return result;
    },
    [projectId, services],
  );
  const stop = useCallback(() => services.playback.stop(), [services]);
  const setRate = useCallback(
    async (next: number) => {
      const result = await services.playback.setRate(next);
      if (!result.ok) setError(result.error.message);
      return result;
    },
    [services],
  );
  const setSleepTimer = useCallback(
    async (mode: import('@/services/playback').SleepTimerMode, minutes?: number) => {
      const result = await services.playback.setSleepTimer(mode, minutes);
      if (!result.ok) setError(result.error.message);
      return result;
    },
    [services],
  );
  const cancelSleepTimer = useCallback(() => services.playback.cancelSleepTimer(), [services]);
  const clearError = useCallback(() => services.playback.clearError(), [services]);

  return { state, error, playChapter, playChapterFromOrdinal, pause, resume, seekToSegment, seekToChapterOffset, stop, setRate, setSleepTimer, cancelSleepTimer, clearError };
}

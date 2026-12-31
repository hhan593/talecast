import { useCallback, useEffect, useState } from 'react';

import { useServices } from '@/container';
import type { PlaybackState } from '@/services/playback';

export function usePlayback(projectId: string) {
  const services = useServices();
  const [state, setState] = useState<PlaybackState>(services.playback.getState());

  useEffect(() => {
    const unsubscribe = services.playback.subscribe((next) => setState(next));
    setState(services.playback.getState());
    return unsubscribe;
  }, [services]);

  const playChapter = useCallback(
    async (chapterId: string, startSegmentIndex = 0, startOffsetMs = 0) => {
      // issue #266：失败不再写无人消费的 hook 级 error，Result 原样透给调用方
      return services.playback.playChapter(projectId, chapterId, startSegmentIndex, startOffsetMs);
    },
    [projectId, services],
  );

  /** 断点续听：按持久化段 ordinal 起播（失败段过滤后队列下标会偏移） */
  const playChapterFromOrdinal = useCallback(
    async (chapterId: string, ordinal: number, offsetMs = 0) => {
      return services.playback.playChapter(projectId, chapterId, 0, offsetMs, ordinal);
    },
    [projectId, services],
  );

  const pause = useCallback(async () => services.playback.pause(), [services]);
  const resume = useCallback(async () => services.playback.resume(), [services]);
  const seekToSegment = useCallback(
    async (index: number, offsetMs = 0) => {
      return services.playback.seekToSegment(index, offsetMs);
    },
    [services],
  );
  /** 收听进度条定位（A11）：章内字符偏移 → 段下标 + 段内毫秒 */
  const seekToChapterOffset = useCallback(
    async (chapterId: string, offset: number) => {
      return services.playback.seekToChapterOffset(projectId, chapterId, offset);
    },
    [projectId, services],
  );
  const stop = useCallback(() => services.playback.stop(), [services]);
  const setRate = useCallback(
    async (next: number) => {
      return services.playback.setRate(next);
    },
    [services],
  );
  const setSleepTimer = useCallback(
    async (mode: import('@/services/playback').SleepTimerMode, minutes?: number) => {
      return services.playback.setSleepTimer(mode, minutes);
    },
    [services],
  );
  const cancelSleepTimer = useCallback(() => services.playback.cancelSleepTimer(), [services]);
  const clearError = useCallback(() => services.playback.clearError(), [services]);

  return { state, playChapter, playChapterFromOrdinal, pause, resume, seekToSegment, seekToChapterOffset, stop, setRate, setSleepTimer, cancelSleepTimer, clearError };
}

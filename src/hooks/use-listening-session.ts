import { useCallback, useEffect, useState } from 'react';
import { Alert } from 'react-native';

import { useI18n } from '@/hooks/use-i18n';
import { usePlayback } from '@/hooks/use-playback';

export interface ListeningSessionOptions {
  /** 无现成音频时转交生成入口 */
  onPlaybackMissing(chapterId: string): void;
  /** 断点续听时回到对应章节 */
  onResumeOpenChapter(chapterId: string): void;
  /** 非阻塞提示 */
  onToast(message: string): void;
}

const SLEEP_MODES = ['off', 'm15', 'm30', 'm60', 'chapter', 'segment'] as const;

/**
 * B6：把「收听会话」从巨型页面组件中收敛出来——播放、断点续听、睡眠定时
 * 三条变更轴共用一个 hook，页面只负责把结果接到抽屉/阅读器。
 */
export function useListeningSession(projectId: string, options: ListeningSessionOptions) {
  const { t } = useI18n();
  const playback = usePlayback(projectId);
  const [resumeListening, setResumeListening] = useState<{
    chapterId: string;
    segmentOrdinal: number;
    offsetMs: number;
  } | null>(null);

  const playWithAlert = useCallback(
    (chapterId: string) => {
      void playback.playChapter(chapterId).then((result) => {
        if (!result.ok) {
          Alert.alert(t('reader.playChapter'), result.error.message, [
            { text: t('common.cancel'), style: 'cancel' },
            { text: t('workbench.generateChapter'), onPress: () => options.onPlaybackMissing(chapterId) },
          ]);
        }
      });
    },
    [playback, options, t],
  );

  const resumeListeningChapter = useCallback(() => {
    if (!resumeListening) return;
    const { chapterId, segmentOrdinal, offsetMs } = resumeListening;
    options.onResumeOpenChapter(chapterId);
    void playback.playChapterFromOrdinal(chapterId, segmentOrdinal, offsetMs).then((result) => {
      // 失败时保留入口：用户修好音频/重新生成后可再试，不让「继续收听」凭空消失
      if (!result.ok) {
        options.onToast(result.error.message);
        return;
      }
      setResumeListening(null);
      options.onToast(t('workbench.resumeListeningStarted'));
    });
  }, [resumeListening, playback, options, t]);

  const sleepStateMode = playback.state.sleepMode;
  const sleepModeKey =
    sleepStateMode === null
      ? 'off'
      : sleepStateMode === 'chapter'
        ? 'chapter'
        : sleepStateMode === 'segment'
          ? 'segment'
          : playback.state.sleepMinutes === 30
            ? 'm30'
            : playback.state.sleepMinutes === 60
              ? 'm60'
              : 'm15';
  const [, setSleepTick] = useState(0);
  useEffect(() => {
    if (playback.state.sleepDeadline === null) return;
    const id = setInterval(() => setSleepTick((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, [playback.state.sleepDeadline]);
  const sleepCountdown =
    playback.state.sleepDeadline === null
      ? null
      : Math.max(0, Math.ceil((playback.state.sleepDeadline - Date.now()) / 1000));
  const sleepLabel =
    sleepModeKey === 'off'
      ? t('reader.sleepOff')
      : sleepModeKey === 'chapter'
        ? t('reader.sleepChapter')
        : sleepModeKey === 'segment'
          ? t('reader.sleepSegment')
          : sleepCountdown !== null
            ? t('reader.sleepCountdown', {
                minutes: Math.floor(sleepCountdown / 60),
                seconds: String(sleepCountdown % 60).padStart(2, '0'),
              })
            : t('reader.sleepMinutes', { minutes: 15 });
  const cycleSleep = useCallback(async () => {
    const next = SLEEP_MODES[(SLEEP_MODES.indexOf(sleepModeKey) + 1) % SLEEP_MODES.length];
    if (next === 'off') {
      playback.cancelSleepTimer();
      return;
    }
    // issue #266：定时器设置失败过去被丢弃（hook 级 error 无人消费）——经既有 onToast 通道透出
    const result =
      next === 'chapter' || next === 'segment'
        ? await playback.setSleepTimer(next)
        : await playback.setSleepTimer('minutes', next === 'm15' ? 15 : next === 'm30' ? 30 : 60);
    if (!result.ok) options.onToast(result.error.message);
  }, [sleepModeKey, playback, options]);

  return {
    playback,
    resumeListening,
    setResumeListening,
    playWithAlert,
    resumeListeningChapter,
    sleepLabel,
    cycleSleep,
  };
}

import { useCallback, useEffect, useRef, useState } from 'react';
import { Platform } from 'react-native';
import { VolumeManager } from 'react-native-volume-manager';

import { MARGINS, type PageTurnStyle } from '@/domain/reader';
import { useAutoScroll } from '@/hooks/use-auto-scroll';
import { usePageSound } from '@/hooks/use-page-sound';

type View = 'chapters' | 'reader' | 'assistant';
type Spacing = 'compact' | 'standard' | 'relaxed';
type FontSize = 'small' | 'standard' | 'large' | 'xlarge';
type Margin = 'narrow' | 'standard' | 'wide';
type Theme = 'paper' | 'green' | 'white' | 'night';
type FontFamily = 'serif' | 'sans' | 'system';
type AutoScrollSpeed = 'off' | 'slow' | 'standard' | 'fast';

interface ReaderPreferenceServices {
  reading: {
    restoreReaderPrefs(projectId: string): Promise<{ mode: 'scroll' | 'paged'; fontSize: FontSize }>;
    saveReaderPrefs(projectId: string, mode: 'scroll' | 'paged', fontSize: FontSize): Promise<void>;
  };
  settings: {
    getSetting(key: string): Promise<string | null>;
    setSetting(key: string, value: string): Promise<void>;
    getPageTurnStyle(): Promise<PageTurnStyle>;
    setPageTurnStyle(style: PageTurnStyle): Promise<void>;
  };
  screenOrientation: {
    allowAll(): Promise<void>;
    lockPortrait(): Promise<void>;
  };
}

/**
 * 阅读器偏好与输入：排版/翻页/亮度/自动滚屏/音量键翻页。
 * 从页面组件拆出，让「阅读器状态」有自己的变更落点。
 */
export function useReaderPreferences(
  projectId: string,
  view: View,
  services: ReaderPreferenceServices,
) {
  const [readerMode, setReaderModeState] = useState<'scroll' | 'paged'>('scroll');
  const [readerFontSize, setReaderFontSizeState] = useState<FontSize>('standard');
  const [readerLineSpacing, setReaderLineSpacingState] = useState<Spacing>('standard');
  const [readerParagraphSpacing, setReaderParagraphSpacingState] = useState<Spacing>('standard');
  const [readerIndent, setReaderIndentState] = useState(true);
  const [readerJustify, setReaderJustifyState] = useState(true);
  const [readerMargin, setReaderMarginState] = useState<Margin>('standard');
  const [readerTheme, setReaderThemeState] = useState<Theme>('paper');
  const [pageTurnStyle, setPageTurnStyleState] = useState<PageTurnStyle>('slide');
  const [readerBrightness, setReaderBrightnessState] = useState(1);
  const [readerEyeCare, setReaderEyeCareState] = useState(false);
  const [readerFontFamily, setReaderFontFamilyState] = useState<FontFamily>('serif');
  const [immersive, setImmersiveState] = useState(true);
  const [volumeKeyTurn, setVolumeKeyTurnState] = useState(false);
  const [pageSound, setPageSoundState] = useState(false);
  const [wordKaraoke, setWordKaraokeState] = useState(false);
  const [allowRotation, setAllowRotationState] = useState(false);
  const [dialogueVoices, setDialogueVoicesState] = useState(true);
  const [autoScrollSpeed, setAutoScrollSpeedState] = useState<AutoScrollSpeed>('off');
  const [autoScrollPaused, setAutoScrollPausedState] = useState(false);
  const [volumeEvent, setVolumeEvent] = useState<{ seq: number; direction: 'up' | 'down' } | null>(null);
  const hydrated = useRef(false);

  useEffect(() => {
    if (hydrated.current) return;
    hydrated.current = true;
    // issue #314：单项设置读失败按「未设置」处理（走默认值分支），不让无 catch 的 then 链泄漏未处理拒绝
    const readSetting = (key: string) => services.settings.getSetting(key).catch(() => null);
    void services.reading
      .restoreReaderPrefs(projectId)
      .then((prefs) => {
        setReaderModeState(prefs.mode);
        setReaderFontSizeState(prefs.fontSize);
      })
      .catch(() => undefined);
    void readSetting('reader-line-spacing').then((v) => {
      if (v === 'compact' || v === 'standard' || v === 'relaxed') setReaderLineSpacingState(v);
    });
    void readSetting('reader-margin').then((v) => {
      if (v === 'narrow' || v === 'standard' || v === 'wide') setReaderMarginState(v);
    });
    void readSetting('reader-paragraph-spacing').then((v) => {
      if (v === 'compact' || v === 'standard' || v === 'relaxed') setReaderParagraphSpacingState(v);
    });
    void readSetting('reader-indent').then((v) => setReaderIndentState(v !== 'off'));
    void readSetting('reader-align').then((v) => setReaderJustifyState(v !== 'off'));
    void readSetting(`dialogue-voices:${projectId}`).then((v) => setDialogueVoicesState(v !== 'off'));
    void readSetting('reader-font-family').then((v) => {
      if (v === 'serif' || v === 'sans' || v === 'system') setReaderFontFamilyState(v);
    });
    void readSetting('reader-immersive').then((v) => setImmersiveState(v !== 'off'));
    void readSetting('volume-key-turn').then((v) => setVolumeKeyTurnState(v === 'on'));
    void readSetting('reader-page-sound').then((v) => setPageSoundState(v === 'on'));
    void readSetting('word-karaoke').then((v) => setWordKaraokeState(v === 'on'));
    void readSetting('reader-allow-rotation').then((v) => setAllowRotationState(v === 'on'));
    void readSetting('reader-theme').then((v) => {
      if (v === 'paper' || v === 'green' || v === 'white' || v === 'night') setReaderThemeState(v);
    });
    void services.settings.getPageTurnStyle().then(setPageTurnStyleState).catch(() => undefined);
    void readSetting('reader-brightness').then((v) => {
      const parsed = v === null ? NaN : Number.parseFloat(v);
      if (Number.isFinite(parsed)) setReaderBrightnessState(Math.min(1, Math.max(0.35, parsed)));
    });
    void readSetting('reader-eye-care').then((v) => setReaderEyeCareState(v === 'on'));
    void readSetting('reader-auto-scroll').then((v) => {
      if (v === 'off' || v === 'slow' || v === 'standard' || v === 'fast') setAutoScrollSpeedState(v);
    });
  }, [projectId, services]);

  useEffect(() => {
    const timer = setTimeout(() => {
      // issue #314：偏好写入失败静默退化（不阻断阅读），也不泄漏未处理拒绝
      void services.settings.setSetting('reader-brightness', readerBrightness.toFixed(2)).catch(() => undefined);
    }, 500);
    return () => clearTimeout(timer);
  }, [readerBrightness, services]);

  useEffect(() => {
    if (view !== 'reader') return;
    const orientation = services.screenOrientation;
    // issue #314：方向锁失败（平台不支持/被占用）静默忽略
    if (allowRotation) void orientation.allowAll().catch(() => undefined);
    else void orientation.lockPortrait().catch(() => undefined);
    return () => {
      void orientation.lockPortrait().catch(() => undefined);
    };
  }, [view, allowRotation, services]);

  const cycleAutoScroll = useCallback(() => {
    setAutoScrollPausedState(false);
    const cycle: AutoScrollSpeed[] = ['off', 'slow', 'standard', 'fast'];
    setAutoScrollSpeedState((prev) => {
      const next = cycle[(cycle.indexOf(prev) + 1) % cycle.length];
      // 自动滚屏档位持久化（issue #204）：此前每次进书都回到 off
      void services.settings.setSetting('reader-auto-scroll', next).catch(() => undefined);
      return next;
    });
  }, [services]);
  const toggleAutoScrollPause = useCallback(() => {
    if (autoScrollSpeed !== 'off') setAutoScrollPausedState((p) => !p);
  }, [autoScrollSpeed]);

  const playPageSound = usePageSound(pageSound);
  const autoScroll = useAutoScroll({
    speed: autoScrollSpeed === 'off' ? 'standard' : autoScrollSpeed,
    fontSize: readerFontSize,
    lineSpacing: readerLineSpacing,
    marginPx: MARGINS[readerMargin],
  });

  const volumeRef = useRef<number | null>(null);
  useEffect(() => {
    if (Platform.OS !== 'android' || !volumeKeyTurn || view !== 'reader') {
      volumeRef.current = null;
      return;
    }
    let cancelled = false;
    void VolumeManager.getVolume()
      .then((v) => {
        if (!cancelled) volumeRef.current = v.volume;
      })
      .catch(() => undefined);
    const listener = VolumeManager.addVolumeListener((result) => {
      const last = volumeRef.current;
      const volume = result.volume;
      if (last === null || Math.abs(volume - last) < 0.02) {
        volumeRef.current = volume;
        return;
      }
      volumeRef.current = volume;
      void VolumeManager.setVolume(last, { showUI: false }).catch(() => undefined);
      setVolumeEvent((prev) => ({
        seq: (prev?.seq ?? 0) + 1,
        direction: volume > last ? 'up' : 'down',
      }));
    });
    return () => {
      cancelled = true;
      listener.remove();
    };
  }, [volumeKeyTurn, view]);

  const selectFontSize = useCallback(
    (key: FontSize) => {
      setReaderFontSizeState(key);
      void services.reading.saveReaderPrefs(projectId, readerMode, key).catch(() => undefined);
    },
    [projectId, readerMode, services],
  );
  const toggleReaderMode = useCallback(() => {
    const next = readerMode === 'paged' ? 'scroll' : 'paged';
    setReaderModeState(next);
    void services.reading.saveReaderPrefs(projectId, next, readerFontSize).catch(() => undefined);
  }, [projectId, readerFontSize, readerMode, services]);
  const selectLineSpacing = useCallback((key: Spacing) => {
    setReaderLineSpacingState(key);
    void services.settings.setSetting('reader-line-spacing', key).catch(() => undefined);
  }, [services]);
  const selectParagraphSpacing = useCallback((key: Spacing) => {
    setReaderParagraphSpacingState(key);
    void services.settings.setSetting('reader-paragraph-spacing', key).catch(() => undefined);
  }, [services]);
  const toggleIndent = useCallback(() => {
    setReaderIndentState((prev) => {
      void services.settings.setSetting('reader-indent', prev ? 'off' : 'on').catch(() => undefined);
      return !prev;
    });
  }, [services]);
  const toggleJustify = useCallback(() => {
    setReaderJustifyState((prev) => {
      void services.settings.setSetting('reader-align', prev ? 'off' : 'on').catch(() => undefined);
      return !prev;
    });
  }, [services]);
  const selectMargin = useCallback((key: Margin) => {
    setReaderMarginState(key);
    void services.settings.setSetting('reader-margin', key).catch(() => undefined);
  }, [services]);
  const selectTheme = useCallback((key: Theme) => {
    setReaderThemeState(key);
    void services.settings.setSetting('reader-theme', key).catch(() => undefined);
  }, [services]);
  const changeBrightness = useCallback((value: number) => {
    setReaderBrightnessState(Math.min(1, Math.max(0.35, value)));
  }, []);
  const toggleEyeCare = useCallback(() => {
    setReaderEyeCareState((prev) => {
      void services.settings.setSetting('reader-eye-care', prev ? 'off' : 'on').catch(() => undefined);
      return !prev;
    });
  }, [services]);
  const selectPageTurnStyle = useCallback(
    (style: PageTurnStyle) => {
      setPageTurnStyleState(style);
      void services.settings.setPageTurnStyle(style).catch(() => undefined);
    },
    [services],
  );
  const selectFontFamily = useCallback((key: FontFamily) => {
    setReaderFontFamilyState(key);
    void services.settings.setSetting('reader-font-family', key).catch(() => undefined);
  }, [services]);
  const toggleDialogueVoices = useCallback(() => {
    setDialogueVoicesState((prev) => {
      void services.settings.setSetting(`dialogue-voices:${projectId}`, prev ? 'off' : 'on').catch(() => undefined);
      return !prev;
    });
  }, [projectId, services]);

  return {
    readerMode,
    readerFontSize,
    readerLineSpacing,
    readerParagraphSpacing,
    readerIndent,
    readerJustify,
    readerMargin,
    readerTheme,
    pageTurnStyle,
    readerBrightness,
    readerEyeCare,
    readerFontFamily,
    immersive,
    volumeKeyTurn,
    pageSound,
    wordKaraoke,
    allowRotation,
    dialogueVoices,
    autoScrollSpeed,
    autoScrollPaused,
    volumeEvent,
    autoScroll,
    playPageSound,
    cycleAutoScroll,
    toggleAutoScrollPause,
    selectFontSize,
    toggleReaderMode,
    selectLineSpacing,
    selectParagraphSpacing,
    toggleIndent,
    toggleJustify,
    selectMargin,
    selectTheme,
    changeBrightness,
    toggleEyeCare,
    selectPageTurnStyle,
    selectFontFamily,
    toggleDialogueVoices,
  };
}

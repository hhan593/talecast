import * as Clipboard from 'expo-clipboard';
import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Platform, useColorScheme ,
  ActivityIndicator,
  Alert,
  FlatList,
  Pressable,
  RefreshControl,
  Text,
  TextInput,
  View,
} from 'react-native';
import { VolumeManager } from 'react-native-volume-manager';

import { ActionSheet, type ActionSheetItem } from '@/components/action-sheet';
import { AssistantView } from '@/components/workbench/assistant-view';
import { EditDialog } from '@/components/edit-dialog';
import { SideDrawer } from '@/components/side-drawer';
import { SmoothProgressBar } from '@/components/workbench/progress-bar';
import { MARGINS, ReaderView, type HighlightRange, type ReaderBookmark } from '@/components/workbench/reader-view';
import { Toast } from '@/components/toast';
import { useAnnotations } from '@/hooks/use-annotations';
import { useAssistant } from '@/hooks/use-assistant';
import { useBookSearch } from '@/hooks/use-book-search';
import { useBookmarks } from '@/hooks/use-bookmarks';
import { useGeneration } from '@/hooks/use-generation';
import { useLibrary } from '@/hooks/use-library';
import { useAutoScroll } from '@/hooks/use-auto-scroll';
import { usePageSound } from '@/hooks/use-page-sound';
import { usePlayback } from '@/hooks/use-playback';
import { useCharacters } from '@/hooks/use-characters';
import { useProject } from '@/hooks/use-project';
import { useServices } from '@/container';
import { useI18n } from '@/hooks/use-i18n';
import type { PageTurnStyle } from '@/domain/reader';
import { splitPreviewSlice } from '@/domain/split';
import { type Paragraph } from '@/domain/source';
import type { Chapter } from '@/domain/types';

export default function ProjectWorkbenchScreen() {
  const params = useLocalSearchParams<{ id: string }>();
  const projectId = params.id;
  const colorScheme = useColorScheme();
  const { project, loading, notFound } = useProject(projectId);
  const services = useServices();
  const { t } = useI18n();
  const library = useLibrary(projectId, project?.revision ?? -1);
  const generation = useGeneration(projectId);
  const bookVoices = useCharacters(projectId);
  const router = useRouter();

  const playback = usePlayback(projectId);
  const assistant = useAssistant(projectId);
  const bookmarks = useBookmarks(projectId);
  const annotations = useAnnotations(projectId);
  const [longPressRange, setLongPressRange] = useState<{ start: number; end: number } | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [chapterMenu, setChapterMenu] = useState<Chapter | null>(null);
  const [chapterEditMenu, setChapterEditMenu] = useState<Chapter | null>(null);
  // 已生成章节表（issue #130）：任务 done 时落一次设置键，目录行据此显示状态点
  const [audioDone, setAudioDone] = useState<Record<string, true>>({});
  const bookSearch = useBookSearch(projectId);
  const [view, setView] = useState<'chapters' | 'reader' | 'assistant'>('chapters');
  const [readerMode, setReaderMode] = useState<'scroll' | 'paged'>('scroll');
  const [readerFontSize, setReaderFontSize] = useState<'small' | 'standard' | 'large' | 'xlarge'>('standard');
  const [readerLineSpacing, setReaderLineSpacing] = useState<'compact' | 'standard' | 'relaxed'>('standard');
  const [readerParagraphSpacing, setReaderParagraphSpacing] = useState<'compact' | 'standard' | 'relaxed'>('standard');
  const [readerIndent, setReaderIndent] = useState(true);
  const [readerJustify, setReaderJustify] = useState(true);
  const [readerMargin, setReaderMargin] = useState<'narrow' | 'standard' | 'wide'>('standard');
  const [readerTheme, setReaderTheme] = useState<'paper' | 'green' | 'white' | 'night'>('paper');
  const [pageTurnStyle, setPageTurnStyle] = useState<PageTurnStyle>('slide');
  const [readerBrightness, setReaderBrightness] = useState(1);
  const [readerEyeCare, setReaderEyeCare] = useState(false);
  const [highlightRange, setHighlightRange] = useState<HighlightRange | null>(null);
  const [catalogView, setCatalogView] = useState<'chapters' | 'bookmarks' | 'notes' | 'search'>('chapters');
  const [searchInput, setSearchInput] = useState('');
  const [dialogueVoices, setDialogueVoices] = useState(true);
  const [autoScrollSpeed, setAutoScrollSpeed] = useState<'off' | 'slow' | 'standard' | 'fast'>('off');
  const [autoScrollPaused, setAutoScrollPaused] = useState(false);
  const [readerFontFamily, setReaderFontFamily] = useState<'serif' | 'sans' | 'system'>('serif');
  const [immersive, setImmersive] = useState(true);
  const [volumeKeyTurn, setVolumeKeyTurn] = useState(false);
  const [pageSound, setPageSound] = useState(false);
  const [volumeEvent, setVolumeEvent] = useState<{ seq: number; direction: 'up' | 'down' } | null>(null);
  const [wordKaraoke, setWordKaraoke] = useState(false);
  // 横屏门控（issue #88）：默认锁定竖屏，用户在设置里开启后阅读屏才跟随旋转
  const [allowRotation, setAllowRotation] = useState(false);
  const [assistantInput, setAssistantInput] = useState('');
  // 右侧抽屉（issue #65）：角色中心/助手/听书/制作入口统一收纳，顶栏只留「···」
  const [drawerOpen, setDrawerOpen] = useState(false);
  // 阅读器右侧抽屉（issue #90）：··· 改开更多菜单，角色中心/助手从阅读器可达
  const [readerDrawerOpen, setReaderDrawerOpen] = useState(false);
  // 目录左侧抽屉（issue #94）：底栏「目录」从左滑出章节列表
  const [catalogDrawerOpen, setCatalogDrawerOpen] = useState(false);
  const [current, setCurrent] = useState<{
    chapter: Chapter;
    chapterText: string;
    paragraphs: Paragraph[];
  } | null>(null);
  const [pendingOffset, setPendingOffset] = useState(0);
  const [lastPageOffset, setLastPageOffset] = useState(-1);
  const [restored, setRestored] = useState(false);
  const [dialog, setDialog] = useState<
    | { kind: 'rename'; chapterId: string; title: string; initial: string }
    | { kind: 'split'; chapterId: string; title: string; initial: string; chapterText: string; chapterStart: number }
    | { kind: 'boundary'; chapterId: string; title: string; initial: string; chapterText: string; chapterStart: number }
    | { kind: 'note-annotation'; title: string; range: { start: number; end: number }; initial: string }
    | { kind: 'edit-note'; title: string; annotationId: string; initial: string }
    | null
  >(null);
  const lastSaveRef = useRef(0);
  const orientation = services.screenOrientation;

  // 亮度偏好（v0.19.0）：滑杆拖动时逐帧改状态，停手 500ms 再落库，避免每帧写 settings
  useEffect(() => {
    const timer = setTimeout(() => {
      void services.settings.setSetting('reader-brightness', readerBrightness.toFixed(2));
    }, 500);
    return () => clearTimeout(timer);
  }, [readerBrightness, services]);

  // 阅读屏横屏（issue #88 门控）：设置开启才跟随旋转，默认锁竖屏；离开恢复竖屏
  useEffect(() => {
    if (view !== 'reader') return;
    if (allowRotation) void orientation.allowAll();
    else void orientation.lockPortrait();
    return () => {
      void orientation.lockPortrait();
    };
  }, [view, allowRotation, orientation]);

  // 自动滚屏（v0.10.0；issue #78 重构）：速度档真实生效，步进由 reader-view
  // 从实际位置推进（手动滚动/跨章后天然对齐）；关闭/暂停时步长传 0
  const playPageSound = usePageSound(pageSound);
  const autoScroll = useAutoScroll({
    speed: autoScrollSpeed === 'off' ? 'standard' : autoScrollSpeed,
    fontSize: readerFontSize,
    lineSpacing: readerLineSpacing,
    marginPx: MARGINS[readerMargin],
  });

  // 音量键翻页（v0.11.0）：Android；监听音量变化→还原音量→下发翻页事件
  const volumeRef = useRef<number | null>(null);
  useEffect(() => {
    if (Platform.OS !== 'android' || !volumeKeyTurn || view !== 'reader') {
      volumeRef.current = null;
      return;
    }
    let cancelled = false;
    void VolumeManager.getVolume().then((v) => {
      if (!cancelled) volumeRef.current = v.volume;
    });
    const listener = VolumeManager.addVolumeListener((result) => {
      const last = volumeRef.current;
      const volume = result.volume;
      if (last === null || Math.abs(volume - last) < 0.02) {
        volumeRef.current = volume;
        return;
      }
      volumeRef.current = volume;
      void VolumeManager.setVolume(last, { showUI: false }); // 还原系统音量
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

  // 阅读会话统计（v0.10.0）：进入阅读计时，离开/切视图结算时长与字数
  const readerSessionRef = useRef<{ at: number; startOffset: number } | null>(null);
  const lastKnownOffsetRef = useRef(0);
  useEffect(() => {
    if (view === 'reader') {
      readerSessionRef.current = { at: Date.now(), startOffset: lastKnownOffsetRef.current };
      return () => {
        const session = readerSessionRef.current;
        if (!session) return;
        const durationMs = Date.now() - session.at;
        const charsRead = Math.max(0, lastKnownOffsetRef.current - session.startOffset);
        readerSessionRef.current = null;
        void services.stats.recordSession(durationMs, charsRead);
      };
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view]);

  // 打开工程恢复上次阅读位置（4.1.1）：直接回到上次阅读的章节与偏移
  const openChapterRef = useRef<(chapterId: string, charOffset?: number) => Promise<void>>(async () => {});
  useEffect(() => {
    if (restored || !library.chapters || library.chapters.length === 0) return;
    setRestored(true);
    void services.reading.restoreReaderPrefs(projectId).then((prefs) => {
      setReaderMode(prefs.mode);
      setReaderFontSize(prefs.fontSize);
    });
    void services.settings.getSetting('reader-line-spacing').then((v) => {
      if (v === 'compact' || v === 'standard' || v === 'relaxed') setReaderLineSpacing(v);
    });
    void services.settings.getSetting('reader-margin').then((v) => {
      if (v === 'narrow' || v === 'standard' || v === 'wide') setReaderMargin(v);
    });
    void services.settings.getSetting('reader-paragraph-spacing').then((v) => {
      if (v === 'compact' || v === 'standard' || v === 'relaxed') setReaderParagraphSpacing(v);
    });
    void services.settings.getSetting('reader-indent').then((v) => setReaderIndent(v !== 'off'));
    void services.settings.getSetting('reader-align').then((v) => setReaderJustify(v !== 'off'));
    void services.settings.getSetting(`dialogue-voices:${projectId}`).then((v) => setDialogueVoices(v !== 'off'));
    void services.settings.getSetting('reader-font-family').then((v) => {
      if (v === 'serif' || v === 'sans' || v === 'system') setReaderFontFamily(v);
    });
    void services.settings.getSetting('reader-immersive').then((v) => setImmersive(v !== 'off'));
    void services.settings.getSetting('volume-key-turn').then((v) => setVolumeKeyTurn(v === 'on'));
    void services.settings.getSetting('reader-page-sound').then((v) => setPageSound(v === 'on'));
    void services.settings.getSetting('word-karaoke').then((v) => setWordKaraoke(v === 'on'));
    void services.settings.getSetting('reader-allow-rotation').then((v) => setAllowRotation(v === 'on'));
    void services.settings.getSetting('reader-theme').then((v) => {
      if (v === 'paper' || v === 'green' || v === 'white' || v === 'night') setReaderTheme(v);
    });
    void services.settings.getPageTurnStyle().then(setPageTurnStyle);
    void services.settings.getSetting('reader-brightness').then((v) => {
      const parsed = v === null ? NaN : Number.parseFloat(v);
      if (Number.isFinite(parsed)) setReaderBrightness(Math.min(1, Math.max(0.35, parsed)));
    });
    void services.settings.getSetting('reader-eye-care').then((v) => setReaderEyeCare(v === 'on'));
    void services.reading.restorePosition(projectId, library.chapters).then((position) => {
      if (!position || position.charOffset === 0) return; // 无历史位置/在开头 → 停留目录
      void openChapterRef.current(position.chapterId, position.charOffset);
    });
     
  }, [library.chapters, restored, projectId, services]);

  const openChapter = useCallback(
    async (chapterId: string, charOffset = 0) => {
      const result = await services.reading.getChapterText(projectId, chapterId);
      if (!result.ok) {
        library.setError(result.error.message);
        return;
      }
      setCurrent({
        chapter: result.value.chapter,
        chapterText: result.value.chapterText,
        paragraphs: result.value.paragraphs,
      });
      setPendingOffset(charOffset);
      // 阅读统计基点随切章重置（issue #32）：否则 charsRead = 跨章全书偏移差，字数统计虚高
      lastKnownOffsetRef.current = charOffset;
      setCurrentOffset(charOffset);
      setView('reader');
    },
    [projectId, services, library],
  );
  openChapterRef.current = openChapter;

  // 章节导航（v0.8.0）：上一章/下一章/拖动条跳章；跳章清除搜索高亮
  const chapters = library.chapters ?? [];
  const chapterIndex = current ? chapters.findIndex((c) => c.id === current.chapter.id) : -1;
  const goChapterDelta = useCallback(
    (delta: number) => {
      if (chapterIndex < 0) return;
      const target = chapters[chapterIndex + delta];
      if (!target) return;
      setHighlightRange(null);
      // 听书中切章：同步切播放源；下一章无音频时 playChapter 失败不改当前播放，仅 toast 提示
      if (playback.state.chapterId === current?.chapter.id && playback.state.status === 'playing') {
        void playback.playChapter(target.id).then((r) => {
          if (!r.ok) setToastMsg(r.error.message);
        });
      }
      void openChapter(target.id, target.startOffset);
    },
    [chapters, chapterIndex, openChapter, current, playback],
  );
  const seekChapter = useCallback(
    (index: number) => {
      const target = chapters[index];
      if (!target) return;
      setHighlightRange(null);
      void openChapter(target.id, target.startOffset);
    },
    [chapters, openChapter],
  );
  const getChapterTitle = useCallback(
    (index: number) => chapters[index]?.title ?? '',
    [chapters],
  );

  // 听书发起（悬浮球/两处抽屉共用）：成功走非阻塞 toast（issue #131，启动是正向时刻不该打断），
  // 失败保留系统 Alert 透出原因
  const startGenerationAlert = useCallback(
    (chapterId: string) => {
      void generation.start(chapterId).then((result) => {
        if (result.ok) setToastMsg(t('workbench.generateStarted'));
        else Alert.alert(t('workbench.generateChapter'), result.error.message);
      });
    },
    [generation, t],
  );

  // 完成时刻（issue #131）：进入 done 的瞬间 toast 庆祝，替代无声的文字变化（peak-end）；
  // 同时把该章记入已生成表并持久化（issue #130 目录状态点数据源）。
  // progress 仅由 watch() 在本会话 start/retry 后置入——缓存复用秒完成的任务首观察即 done，
  // 也算翻转（守卫只挡 done→done 的重复轮询，不挡首观察）。
  const prevJobStatus = useRef<string | null>(null);
  useEffect(() => {
    const status = generation.progress?.status ?? null;
    const doneChapterId = generation.progress?.chapterId ?? null;
    if (prevJobStatus.current !== 'done' && status === 'done' && doneChapterId) {
      setToastMsg(t('workbench.jobDoneToast'));
      setAudioDone((prev) => {
        if (prev[doneChapterId]) return prev;
        const next = { ...prev, [doneChapterId]: true as const };
        void services.settings.setSetting(`audio-done:${projectId}`, JSON.stringify(next));
        return next;
      });
    }
    prevJobStatus.current = status;
  }, [generation.progress?.status, generation.progress, t, projectId, services]);

  // 已生成表装载：目录挂载时读回持久化键（本版之前的生成不回溯，状态点自新任务起累计）
  useEffect(() => {
    void services.settings.getSetting(`audio-done:${projectId}`).then((v) => {
      if (v) {
        try {
          setAudioDone(JSON.parse(v) as Record<string, true>);
        } catch {
          // 坏数据静默退化：状态点不显示，不影响制作流程
        }
      }
    });
  }, [projectId, services]);

  // 后台预生成可见性（issue #146）：订阅服务任务事件——running 时行内显示「预生成中」，
  // done 时写已生成表（与 UI watch 路径的写入天然去重）
  const [pregenRunningId, setPregenRunningId] = useState<string | null>(null);
  useEffect(() => {
    const unsubscribe = generation.onJobActivity((event) => {
      if (event.status === 'running') {
        setPregenRunningId(event.chapterId);
        return;
      }
      setPregenRunningId(null);
      if (event.status !== 'done') return;
      setAudioDone((prev) => {
        if (prev[event.chapterId]) return prev;
        const next = { ...prev, [event.chapterId]: true as const };
        void services.settings.setSetting(`audio-done:${projectId}`, JSON.stringify(next));
        return next;
      });
    });
    return unsubscribe;
  }, [generation, projectId, services]);
  const playWithAlert = useCallback(
    (chapterId: string) => {
      void playback.playChapter(chapterId).then((result) => {
        if (!result.ok) {
          Alert.alert(t('reader.playChapter'), result.error.message, [
            { text: t('common.cancel'), style: 'cancel' },
            { text: t('workbench.generateChapter'), onPress: () => startGenerationAlert(chapterId) },
          ]);
        }
      });
    },
    [playback, startGenerationAlert, t],
  );

  // 重新分章（issue #65 收进右侧抽屉）：提案生成后跳审阅
  const handleResplit = useCallback(() => {
    void library.resplit().then((result) => {
      if (result.ok && result.value && typeof result.value === 'object' && 'proposalId' in result.value) {
        router.push({
          pathname: '/project/[id]/review',
          params: { id: projectId, proposalId: String((result.value as { proposalId: string }).proposalId) },
        });
      }
    });
  }, [library, projectId, router]);

  // 章节操作（issue #130 重做）：长按弹底部 ActionSheet——试听/生成/删除直达，
  // 编辑类（重命名/拆分/边界）收敛进二级「编辑…」面板；删除保留系统 Alert 双重确认
  const buildChapterActions = useCallback((chapter: Chapter) => setChapterMenu(chapter), []);

  const chapterMenuItems: ActionSheetItem[] = chapterMenu
    ? [
        { key: 'preview', label: t('workbench.previewFirst'), icon: 'play-outline', onPress: () => void generation.preview(chapterMenu.id) },
        { key: 'generate', label: t('workbench.generateChapter'), icon: 'sparkles-outline', onPress: () => void startGenerationAlert(chapterMenu.id) },
        { key: 'edit', label: t('workbench.actionEdit'), icon: 'create-outline', onPress: () => setChapterEditMenu(chapterMenu) },
        {
          key: 'delete',
          label: t('common.delete'),
          icon: 'trash-outline',
          destructive: true,
          onPress: () =>
            Alert.alert(t('workbench.deleteChapter'), t('workbench.deleteChapterConfirm', { title: chapterMenu.title }), [
              { text: t('common.cancel'), style: 'cancel' },
              { text: t('common.delete'), style: 'destructive', onPress: () => void library.remove(chapterMenu.id) },
            ]),
        },
      ]
    : [];

  const chapterEditMenuItems: ActionSheetItem[] = chapterEditMenu
    ? [
        { key: 'rename', label: t('workbench.rename'), icon: 'text-outline', onPress: () => setDialog({ kind: 'rename', chapterId: chapterEditMenu.id, title: t('workbench.renameTitle'), initial: chapterEditMenu.title }) },
        {
          key: 'split',
          label: t('workbench.split'),
          icon: 'cut-outline',
          onPress: () => {
            // 拉章节文本供前后文预览（issue #135）：切点落在哪句话中间，确认前看得见
            void services.libraryQuery.readChapterSlice(projectId, chapterEditMenu.id).then((slice) => {
              setDialog({
                kind: 'split',
                chapterId: chapterEditMenu.id,
                title: t('workbench.splitTitle'),
                initial: String(Math.floor((chapterEditMenu.startOffset + chapterEditMenu.endOffset) / 2)),
                chapterText: slice?.chapterText ?? '',
                chapterStart: chapterEditMenu.startOffset,
              });
            });
          },
        },
        {
          key: 'boundary',
          label: t('workbench.boundary'),
          icon: 'move-outline',
          onPress: () => {
            void services.libraryQuery.readChapterSlice(projectId, chapterEditMenu.id).then((slice) => {
              setDialog({
                kind: 'boundary',
                chapterId: chapterEditMenu.id,
                title: t('workbench.boundaryTitle'),
                initial: String(chapterEditMenu.endOffset),
                chapterText: slice?.chapterText ?? '',
                chapterStart: chapterEditMenu.startOffset,
              });
            });
          },
        },
      ]
    : [];

  // 划线与笔记（v0.12.0）：当前书全部区间下发给阅读器渲染
  const annotationRanges = useMemo(
    () => annotations.annotations.map((a) => ({ start: a.startOffset, end: a.endOffset })),
    [annotations.annotations],
  );
  /** 书签列表（v0.19.0 阅读器底栏入口）：补上章节标题，供阅读器直接展示 */
  const readerBookmarks = useMemo<ReaderBookmark[]>(
    () =>
      bookmarks.bookmarks.map((bookmark) => ({
        id: bookmark.id,
        chapterId: bookmark.chapterId,
        charOffset: bookmark.charOffset,
        excerpt: bookmark.excerpt,
        chapterTitle: chapters.find((chapter) => chapter.id === bookmark.chapterId)?.title ?? '',
      })),
    [bookmarks.bookmarks, chapters],
  );

  const handleAnnotate = useCallback(
    (kind: 'underline' | 'note' | 'copy') => {
      if (!current || !longPressRange) return;
      if (kind === 'copy') {
        void Clipboard.setStringAsync(current.chapterText.slice(longPressRange.start, longPressRange.end));
        setLongPressRange(null);
        return;
      }
      if (kind === 'underline') {
        void annotations
          .add(current.chapter.id, longPressRange.start, longPressRange.end, '')
          .then((result) => {
            // 失败保留选区并提示（issue #33）：静默关闭会让用户误以为已保存
            if (result.ok) setLongPressRange(null);
            else Alert.alert(t('workbench.underlineFailed'), result.error.message);
          });
        return;
      }
      // 笔记：对话框输入后写入
      setDialog({ kind: 'note-annotation', title: t('workbench.writeNoteTitle'), range: longPressRange, initial: '' });
    },
    [annotations, current, longPressRange],
  );

  // 睡眠定时循环（v0.11.0）：关 → 15 分 → 30 分 → 60 分 → 播完本章 → 播完本段 → 关
  const sleepModes = ['off', 'm15', 'm30', 'm60', 'chapter', 'segment'] as const;
  const [sleepModeKey, setSleepModeKey] = useState<(typeof sleepModes)[number]>('off');
  const sleepLabel =
    sleepModeKey === 'off'
      ? t('reader.sleepOff')
      : sleepModeKey === 'm15'
        ? t('reader.sleepMinutes', { minutes: 15 })
        : sleepModeKey === 'm30'
          ? t('reader.sleepMinutes', { minutes: 30 })
          : sleepModeKey === 'm60'
            ? t('reader.sleepMinutes', { minutes: 60 })
            : sleepModeKey === 'chapter'
              ? t('reader.sleepChapter')
              : t('reader.sleepSegment');
  const cycleSleep = useCallback(async () => {
    const next = sleepModes[(sleepModes.indexOf(sleepModeKey) + 1) % sleepModes.length];
    setSleepModeKey(next);
    if (next === 'off') {
      playback.cancelSleepTimer();
      return;
    }
    if (next === 'chapter' || next === 'segment') {
      await playback.setSleepTimer(next);
      return;
    }
    const minutes = next === 'm15' ? 15 : next === 'm30' ? 30 : 60;
    await playback.setSleepTimer('minutes', minutes);
  }, [sleepModeKey, playback]);

  // 本章剩余时长预估（v0.11.0）：听读按当前倍速语速（≈4.2 字/秒@1×），阅读按 500 字/分
  const [currentOffset, setCurrentOffset] = useState(0);
  const chapterEta = useMemo(() => {
    if (!current) return null;
    const remaining = Math.max(0, current.chapter.endOffset - currentOffset);
    if (remaining === 0) return null;
    const listening = playback.state.chapterId === current.chapter.id && playback.state.status === 'playing';
    const minutes = listening
      ? remaining / (4.2 * playback.state.rate * 60)
      : remaining / 500;
    return t('workbench.remainingMinutes', { minutes: Math.max(1, Math.ceil(minutes)) });
  }, [current, currentOffset, playback.state.chapterId, playback.state.status, playback.state.rate]);

  const saveReadingPosition = useCallback(
    (chapterId: string, charOffset: number) => {
      const now = Date.now();
      if (now - lastSaveRef.current < 1500) return; // 节流
      lastSaveRef.current = now;
      void services.reading.savePosition(projectId, chapterId, charOffset);
    },
    [projectId, services],
  );

  // 滚动模式顶边段变化（阅读器按 scrollY 互查后上报）：统计基点/ETA/节流落库
  const handleVisibleCharOffset = useCallback(
    (charOffset: number) => {
      if (!current) return;
      lastKnownOffsetRef.current = charOffset;
      setCurrentOffset(charOffset);
      saveReadingPosition(current.chapter.id, charOffset);
    },
    [current, saveReadingPosition],
  );

  if (loading) {
    return (
      <View className="flex-1 items-center justify-center bg-paper dark:bg-paper-night">
        <ActivityIndicator />
      </View>
    );
  }
  if (notFound || !project) {
    return (
      <View className="flex-1 items-center justify-center gap-3 bg-paper dark:bg-paper-night">
        <Text className="text-base text-ink dark:text-ink-night">{t('workbench.missingBook')}</Text>
        <Pressable accessibilityRole="button" className="rounded-xl bg-accent px-4 py-2" onPress={() => router.back()}>
          <Text className="font-semibold text-white">{t('workbench.backToShelf')}</Text>
        </Pressable>
      </View>
    );
  }

  // ------------------------------------------------------------------ 正文视图
  // ------------------------------------------------------------------ 右侧抽屉
  const inkColor = colorScheme === 'dark' ? '#EAE3D5' : '#2C2822';
  // 早退 return 之下不再调 hook：Set 直接按次渲染构建（章节数量级，无性能问题）
  const chapterIds = new Set(chapters.map((c) => c.id));
  const playingThisBook =
    playback.state.chapterId !== null && chapterIds.has(playback.state.chapterId) && playback.state.status === 'playing';
  const pausedThisBook =
    playback.state.chapterId !== null && chapterIds.has(playback.state.chapterId) && playback.state.status === 'paused';
  const drawerEntry = (params: {
    icon:
      | 'headset-outline'
      | 'people-outline'
      | 'chatbubble-ellipses-outline'
      | 'document-text-outline'
      | 'mic-outline'
      | 'time-outline'
      | 'musical-notes-outline';
    label: string;
    active?: boolean;
    onPress: () => void;
  }) => (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: params.active === true }}
      className={`mt-2 flex-row items-center gap-3 rounded-xl px-4 py-3 ${
        params.active ? 'bg-accent-soft dark:bg-accent-nightsoft' : 'bg-raised dark:bg-raised-night'
      }`}
      onPress={params.onPress}
    >
      <Ionicons name={params.icon} size={18} color={params.active ? '#B5442D' : inkColor} />
      <Text
        className={`flex-1 text-sm ${params.active ? 'text-accent dark:text-accent-night' : 'text-ink dark:text-ink-night'}`}
        numberOfLines={1}
      >
        {params.label}
      </Text>
    </Pressable>
  );

  if (view === 'reader' && current) {
    // 本章听书状态（issue #90：阅读器 ··· 抽屉条目用）
    const listeningHere =
      playback.state.chapterId === current.chapter.id && playback.state.status === 'playing';
    const pausedHere =
      playback.state.chapterId === current.chapter.id && playback.state.status === 'paused';
    return (
      <View className="flex-1">
      <ReaderView
        chapterTitle={current.chapter.title}
        chapterText={current.chapterText}
        chapterBaseOffset={current.chapter.startOffset}
        mode={readerMode}
        fontSize={readerFontSize}
        followPlayback={true}
        paragraphs={current.paragraphs}
        lineSpacing={readerLineSpacing}
        paragraphSpacing={readerParagraphSpacing}
        indentEnabled={readerIndent}
        justifyEnabled={readerJustify}
        margin={readerMargin}
        theme={readerTheme}
        brightness={readerBrightness}
        eyeCare={readerEyeCare}
        pageTurnStyle={pageTurnStyle}
        initialOffset={pendingOffset}
        highlightOffset={
          playback.state.chapterId === current.chapter.id ? playback.state.segmentStartOffset : null
        }
        highlightRange={highlightRange}
        playingThisChapter={playback.state.chapterId === current.chapter.id}
        playbackStatus={playback.state.status}
        playbackRate={playback.state.rate}
        segmentIndex={playback.state.segmentIndex}
        segmentCount={playback.state.segmentCount}
        chapterIndex={Math.max(chapterIndex, 0)}
        chapterCount={chapters.length}
        getChapterTitle={getChapterTitle}
        hasPrevChapter={chapterIndex > 0}
        hasNextChapter={chapterIndex >= 0 && chapterIndex < chapters.length - 1}
        onPrevChapter={() => goChapterDelta(-1)}
        onNextChapter={() => goChapterDelta(1)}
        onSeekChapter={seekChapter}
        onVisibleCharOffset={handleVisibleCharOffset}
        onBack={() => {
          setHighlightRange(null);
          setView('chapters');
        }}
        onPause={() => void playback.pause()}
        onResume={() => void playback.resume()}
        onCycleRate={() => {
          const rates = [0.8, 1.0, 1.2, 1.5, 2.0];
          const next = rates[(rates.indexOf(playback.state.rate) + 1) % rates.length];
          void playback.setRate(next);
        }}
        onSelectFontSize={(key) => {
          setReaderFontSize(key);
          void services.reading.saveReaderPrefs(projectId, readerMode, key);
        }}
        onSelectLineSpacing={(key) => {
          setReaderLineSpacing(key);
          void services.settings.setSetting('reader-line-spacing', key);
        }}
        onSelectParagraphSpacing={(key) => {
          setReaderParagraphSpacing(key);
          void services.settings.setSetting('reader-paragraph-spacing', key);
        }}
        onToggleIndent={() => {
          const next = !readerIndent;
          setReaderIndent(next);
          void services.settings.setSetting('reader-indent', next ? 'on' : 'off');
        }}
        onToggleJustify={() => {
          const next = !readerJustify;
          setReaderJustify(next);
          void services.settings.setSetting('reader-align', next ? 'on' : 'off');
        }}
        onSelectMargin={(key) => {
          setReaderMargin(key);
          void services.settings.setSetting('reader-margin', key);
        }}
        onSelectTheme={(key) => {
          setReaderTheme(key);
          void services.settings.setSetting('reader-theme', key);
        }}
        onBrightnessChange={(value) => setReaderBrightness(Math.min(1, Math.max(0.35, value)))}
        onToggleEyeCare={() => {
          const next = !readerEyeCare;
          setReaderEyeCare(next);
          void services.settings.setSetting('reader-eye-care', next ? 'on' : 'off');
        }}
        onToggleMode={() => {
          const next = readerMode === 'paged' ? 'scroll' : 'paged';
          setReaderMode(next);
          void services.reading.saveReaderPrefs(projectId, next, readerFontSize);
        }}
        onSelectPageTurnStyle={(style) => {
          setPageTurnStyle(style);
          void services.settings.setPageTurnStyle(style);
        }}
        onPageChange={(charOffset) => {
          setLastPageOffset(charOffset);
          lastKnownOffsetRef.current = charOffset;
          setCurrentOffset(charOffset);
          saveReadingPosition(current.chapter.id, charOffset);
        }}
        autoScrollStep={
          readerMode === 'scroll' && autoScrollSpeed !== 'off' && !autoScrollPaused
            ? autoScroll.stepPx
            : 0
        }
        autoScrollSpeedLabel={
          autoScrollSpeed === 'off'
            ? t('common.off')
            : autoScrollSpeed === 'slow'
              ? t('characters.rateSlow')
              : autoScrollSpeed === 'standard'
                ? t('reader.medium')
                : t('characters.rateFast')
        }
        onCycleAutoScroll={() => {
          setAutoScrollPaused(false);
          const cycle: ('off' | 'slow' | 'standard' | 'fast')[] = ['off', 'slow', 'standard', 'fast'];
          setAutoScrollSpeed(cycle[(cycle.indexOf(autoScrollSpeed) + 1) % cycle.length]);
        }}
        onSeekSegment={(index) => void playback.seekToSegment(index)}
        onScrollTap={() => {
          if (autoScrollSpeed !== 'off') setAutoScrollPaused((p) => !p);
        }}
        annotations={annotationRanges}
        wordHighlight={wordKaraoke ? (playback.state.wordHighlight ?? null) : null}
        longPressRange={longPressRange}
        onLongPressText={setLongPressRange}
        onAnnotate={handleAnnotate}
        fontFamily={readerFontFamily}
        onSelectFontFamily={(key) => {
          setReaderFontFamily(key);
          void services.settings.setSetting('reader-font-family', key);
        }}
        chapterEta={chapterEta}
        sleepLabel={sleepLabel}
        onCycleSleep={() => void cycleSleep()}
        volumeEvent={volumeEvent}
        pageSoundEnabled={pageSound}
        playPageSound={playPageSound}
        immersive={immersive}
        onAddBookmark={() => {
          const offset = lastPageOffset >= 0 ? lastPageOffset : pendingOffset;
          const excerpt = current.chapterText.slice(offset, offset + 20);
          void bookmarks.add(current.chapter.id, offset, excerpt);
        }}
        bookmarks={readerBookmarks}
        onOpenBookmark={(bookmark) => {
          setHighlightRange(null);
          void openChapter(bookmark.chapterId, bookmark.charOffset);
        }}
        onDeleteBookmark={(bookmarkId) => void bookmarks.remove(bookmarkId)}
        onOpenDrawer={() => setReaderDrawerOpen(true)}
        onOpenCatalog={() => setCatalogDrawerOpen(true)}
        narratorVoiceName={bookVoices.voiceName(bookVoices.narratorBinding?.voiceId ?? null)}
        narratorVoiceId={bookVoices.narratorBinding?.voiceId ?? null}
        voices={bookVoices.voices}
        voicesRefreshing={bookVoices.busy}
        onRefreshVoices={() => void bookVoices.refreshVoices()}
        onPickNarratorVoice={(voiceId) => void bookVoices.bindNarrator(voiceId).then((result) => {
          if (result?.ok) {
            void generation.start(current.chapter.id).then((gen) => {
              if (gen?.ok) setToastMsg(t('workbench.generateStarted'));
            });
          }
        })}
        onPreviewVoice={(voiceId) => void generation.previewVoice(voiceId)}
        previewingVoiceId={generation.previewingVoiceId}
        onPlayChapter={() => playWithAlert(current.chapter.id)}
      />
      {/* 阅读器右侧抽屉（issue #90）：··· = 更多菜单；设置面板入口仍在底栏「设置」 */}
      <SideDrawer side="right" open={readerDrawerOpen} onClose={() => setReaderDrawerOpen(false)}>
        {drawerEntry({
          icon: 'headset-outline',
          label: listeningHere ? t('reader.pause') : t('workbench.listenBook'),
          active: listeningHere || pausedHere,
          onPress: () => {
            setReaderDrawerOpen(false);
            if (listeningHere) void playback.pause();
            else if (pausedHere) void playback.resume();
            else playWithAlert(current.chapter.id);
          },
        })}
        {drawerEntry({
          icon: 'musical-notes-outline',
          label: t('workbench.generateChapter'),
          onPress: () => {
            setReaderDrawerOpen(false);
            startGenerationAlert(current.chapter.id);
          },
        })}
        {drawerEntry({
          icon: 'people-outline',
          label: t('workbench.characters'),
          onPress: () => {
            setReaderDrawerOpen(false);
            router.push({ pathname: '/project/[id]/characters', params: { id: projectId } });
          },
        })}
        {drawerEntry({
          icon: 'chatbubble-ellipses-outline',
          label: t('workbench.assistant'),
          onPress: () => {
            setReaderDrawerOpen(false);
            setView('assistant');
          },
        })}
      </SideDrawer>
      {/* 目录左侧抽屉（issue #94）：底栏「目录」从左滑出章节列表，当前章高亮 */}
      <SideDrawer side="left" open={catalogDrawerOpen} onClose={() => setCatalogDrawerOpen(false)}>
        <Text className="mb-2 text-xs text-muted dark:text-muted-night">
          {t('reader.catalog')} · {Math.max(chapterIndex, 0) + 1}/{chapters.length}
        </Text>
        <FlatList
          className="flex-1"
          data={chapters}
          keyExtractor={(item) => item.id}
          renderItem={({ item, index }) => {
            const active = index === chapterIndex;
            return (
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                className={`flex-row items-center rounded-lg px-3 py-2.5 ${
                  active ? 'bg-accent-soft dark:bg-accent-nightsoft' : ''
                }`}
                onPress={() => {
                  setCatalogDrawerOpen(false);
                  if (!active) seekChapter(index);
                }}
              >
                <Text className={`mr-3 w-7 text-xs ${active ? 'text-accent dark:text-accent-night' : 'text-faint'}`}>
                  {index + 1}
                </Text>
                <Text
                  className={`flex-1 text-sm ${active ? 'font-semibold text-accent dark:text-accent-night' : 'text-ink dark:text-ink-night'}`}
                  numberOfLines={1}
                >
                  {item.title}
                </Text>
                {active ? <Ionicons name="checkmark" size={14} color="#B5442D" /> : null}
              </Pressable>
            );
          }}
        />
      </SideDrawer>
      </View>
    );
  }

  // ------------------------------------------------------------------ 助手视图
  if (view === 'assistant') {
    return (
      <AssistantView
        messages={assistant.messages}
        streaming={assistant.streaming}
        streamText={assistant.streamText}
        error={assistant.error}
        hasEarlier={assistant.hasEarlier}
        input={assistantInput}
        scope={assistant.scope}
        chapters={chapters.map((c) => ({ id: c.id, title: c.title, startOffset: c.startOffset, endOffset: c.endOffset }))}
        selection={longPressRange}
        onScopeChange={assistant.setScope}
        onBack={() => setView('chapters')}
        onLoadEarlier={() => void assistant.loadEarlier()}
        onInputChange={setAssistantInput}
        onSend={(text) => {
          setAssistantInput('');
          void assistant.send(text);
        }}
        onOpenProposal={(proposalId) =>
          router.push({
            pathname: '/project/[id]/review',
            params: { id: projectId, proposalId },
          })
        }
      />
    );
  }

  // ------------------------------------------------------------------ 目录视图
  return (
    <View className="flex-1 bg-paper px-4 pb-6 pt-14 dark:bg-paper-night">
      <View className="flex-row items-start justify-between gap-2">
        <View className="flex-1">
          <Text className="font-serif text-2xl font-bold text-ink dark:text-ink-night" numberOfLines={1}>
            {project.title}
          </Text>
          <Text className="mt-1 text-xs text-muted dark:text-muted-night">
            {library.source ? t('workbench.sourceSuffix', { name: library.source.filename }) : ''}
          </Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('workbench.more')}
          className="h-11 w-11 items-center justify-center rounded-lg bg-raised dark:bg-raised-night"
          onPress={() => setDrawerOpen(true)}
        >
          <Ionicons name="ellipsis-horizontal" size={20} color={inkColor} />
        </Pressable>
      </View>

      {library.error ? (
        <Text className="mt-3 rounded-lg bg-danger-soft p-3 text-sm text-danger dark:bg-danger-nightsoft dark:text-danger-night">
          {library.error}
        </Text>
      ) : null}

      {generation.progress ? (
        <View className="mt-3 rounded-xl bg-card p-4 dark:bg-card-night">
          <View className="flex-row items-center justify-between">
            <Text className="font-semibold text-ink dark:text-ink-night">
              {t('workbench.jobTitle')} ·{' '}
              {generation.progress.status === 'done'
                ? t('workbench.jobDone')
                : generation.progress.status === 'failed'
                  ? t('workbench.jobFailed')
                  : t('workbench.jobRunning', { progress: generation.progress.progress, total: generation.progress.totalSegments })}
            </Text>
            {generation.progress.status === 'failed' ? (
              <Pressable accessibilityRole="button"
                className="rounded-lg bg-gold px-3 py-1.5"
                disabled={generation.busy}
                onPress={() => void generation.retry(generation.progress!.jobId)}
              >
                <Text className="text-xs font-semibold text-white">{t('workbench.retryMissing')}</Text>
              </Pressable>
            ) : null}
            {generation.progress.status === 'done' ? (
              <Pressable accessibilityRole="button"
                className="rounded-lg bg-raised px-3 py-1.5 dark:bg-raised-night"
                disabled={generation.busy}
                onPress={() => void generation.exportChapter(generation.progress!.jobId)}
              >
                <Text className="text-xs text-ink dark:text-ink-night">{t('workbench.exportMp3')}</Text>
              </Pressable>
            ) : null}
            {generation.progress.status === 'running' || generation.progress.status === 'pending' ? (
              <Pressable accessibilityRole="button"
                className="rounded-lg bg-raised px-3 py-1.5 dark:bg-card-night"
                onPress={() => void generation.cancel(generation.progress!.jobId)}
              >
                <Text className="text-xs text-ink dark:text-ink-night">{t('common.cancel')}</Text>
              </Pressable>
            ) : null}
          </View>
          <SmoothProgressBar progress={generation.progress.progress} total={generation.progress.totalSegments} />
          <Text className="mt-2 text-xs text-muted dark:text-muted-night" numberOfLines={3}>
            {generation.progress.error ?? t('workbench.jobProgress', { progress: generation.progress.progress, total: generation.progress.totalSegments })}
          </Text>
        </View>
      ) : null}

      {!library.source ? (
        <Pressable accessibilityRole="button"
          className="mt-3 items-center rounded-xl bg-accent py-2.5 active:bg-accent-deep"
          disabled={library.busy}
          onPress={() => void library.pickImportTxt()}
        >
          <Text className="font-semibold text-white">{t('workbench.importTxt')}</Text>
        </Pressable>
      ) : null}

      {/* 目录三分区（v0.8.0）：章节 / 书签列表（含摘录） / 全文搜索 */}
      <View className="mt-3 flex-row gap-2">
        {([
          ['chapters', `${t('workbench.chapters')}${chapters.length > 0 ? ` ${chapters.length}` : ''}`],
          ['bookmarks', `${t('workbench.bookmarks')}${bookmarks.bookmarks.length > 0 ? ` ${bookmarks.bookmarks.length}` : ''}`],
          ['notes', `${t('workbench.notes')}${annotations.annotations.length > 0 ? ` ${annotations.annotations.length}` : ''}`],
          ['search', t('workbench.search')],
        ] as const).map(([key, label]) => (
          <Pressable accessibilityRole="button"
            key={key}
            className={`flex-1 items-center rounded-xl py-2 ${
              catalogView === key ? 'bg-accent' : 'bg-raised dark:bg-card-night'
            }`}
            onPress={() => setCatalogView(key)}
          >
            <Text
              className={`text-sm ${catalogView === key ? 'font-semibold text-white' : 'text-ink dark:text-ink-night'}`}
            >
              {label}
            </Text>
          </Pressable>
        ))}
      </View>

      {catalogView === 'chapters' ? (
      <FlatList
        className="mt-3"
        data={library.chapters ?? []}
        keyExtractor={(item) => item.id}
        refreshControl={<RefreshControl refreshing={library.busy} onRefresh={() => void library.refresh()} />}
        renderItem={({ item, index }) => {
          // 行内状态维度（issue #130）：生成中显示迷你百分比，已完成显示状态点——修复「千章一律」
          const runningThis =
            generation.progress !== null &&
            generation.progress.chapterId === item.id &&
            (generation.progress.status === 'running' || generation.progress.status === 'pending');
          // 后台预生成（issue #146）：事件订阅驱动，行内显示「预生成中」
          const pregenThis = !runningThis && pregenRunningId === item.id;
          const doneThis = !runningThis && !pregenThis && audioDone[item.id] === true;
          return (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${index + 1}. ${item.title}${
              runningThis
                ? `, ${t('workbench.jobTitle')}`
                : pregenThis
                  ? `, ${t('workbench.pregenRunning')}`
                  : doneThis
                    ? `, ${t('workbench.audioDone')}`
                    : ''
            }`}
            className="rounded-xl bg-card px-4 py-3 active:bg-raised dark:bg-card-night dark:active:bg-raised-night"
            onPress={() => void openChapter(item.id)}
            onLongPress={() => buildChapterActions(item)}
          >
            <View className="flex-row items-center gap-2">
              <Text className="flex-1 font-semibold text-ink dark:text-ink-night" numberOfLines={1}>
                {index + 1}. {item.title}
              </Text>
              {runningThis ? (
                <Text className="text-[10px] font-semibold text-accent dark:text-accent-night">
                  {Math.round(
                    (generation.progress!.progress / Math.max(generation.progress!.totalSegments, 1)) * 100,
                  )}
                  %
                </Text>
              ) : pregenThis ? (
                <Text className="text-[10px] text-muted dark:text-muted-night">{t('workbench.pregenRunning')}</Text>
              ) : doneThis ? (
                <View className="flex-row items-center gap-1">
                  <View className="h-1.5 w-1.5 rounded-full bg-ok" />
                  <Text className="text-[10px] text-ok">{t('workbench.audioDone')}</Text>
                </View>
              ) : null}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={
                  runningThis
                    ? t('workbench.jobTitle')
                    : pregenThis
                      ? t('workbench.pregenRunning')
                      : doneThis
                        ? t('reader.playChapter')
                        : t('workbench.generateChapter')
                }
                className="h-9 w-9 items-center justify-center rounded-lg bg-raised dark:bg-raised-night"
                hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                disabled={runningThis || pregenThis}
                onPress={() => {
                  if (runningThis || pregenThis) return;
                  if (doneThis) playWithAlert(item.id);
                  else void startGenerationAlert(item.id);
                }}
              >
                <Ionicons
                  name={runningThis || pregenThis ? 'hourglass-outline' : doneThis ? 'play-outline' : 'sparkles-outline'}
                  size={16}
                  color={inkColor}
                />
              </Pressable>
            </View>
          </Pressable>
          );
        }}
        ItemSeparatorComponent={() => <View className="h-2" />}
        ListEmptyComponent={
          <View className="items-center py-16">
            <Text className="text-center text-sm text-muted dark:text-muted-night">
              {t('workbench.catalogEmpty')}
            </Text>
          </View>
        }
      />
      ) : null}

      {catalogView === 'bookmarks' ? (
        <FlatList
          className="mt-3"
          data={bookmarks.bookmarks}
          keyExtractor={(item) => item.id}
          renderItem={({ item }) => (
            <View className="rounded-xl bg-card px-4 py-3 dark:bg-card-night">
              <Pressable accessibilityRole="button"
                onPress={() => {
                  setHighlightRange(null);
                  void openChapter(item.chapterId, item.charOffset);
                }}
              >
                <Text className="text-sm text-ink dark:text-ink-night" numberOfLines={3}>
                  {item.excerpt}
                </Text>
                <Text className="mt-1 text-xs text-faint">
                  {new Date(item.createdAt).toLocaleString()}
                </Text>
              </Pressable>
              <Pressable accessibilityRole="button"
                className="mt-2 self-start rounded-md bg-danger-soft px-2 py-1 dark:bg-danger-nightsoft"
                onPress={() =>
                  Alert.alert(t('common.delete'), t('annotations.deleteBookmarkConfirm'), [
                    { text: t('common.cancel'), style: 'cancel' },
                    { text: t('common.delete'), style: 'destructive', onPress: () => void bookmarks.remove(item.id) },
                  ])
                }
              >
                <Text className="text-xs text-danger dark:text-danger-night">{t('common.delete')}</Text>
              </Pressable>
            </View>
          )}
          ItemSeparatorComponent={() => <View className="h-2" />}
          ListEmptyComponent={
            <View className="items-center py-16">
              <Text className="text-center text-sm text-muted dark:text-muted-night">
                {t('workbench.bookmarksEmpty')}
              </Text>
            </View>
          }
        />
      ) : null}

      {catalogView === 'notes' ? (
        <View className="mt-3 flex-1">
          {annotations.annotations.length > 0 ? (
            <Pressable
              accessibilityRole="button"
              className="mb-2 items-center rounded-xl bg-raised py-2.5 dark:bg-card-night"
              onPress={() => {
                void services.annotations
                  .exportMarkdown(projectId)
                  .then((result) => {
                    if (!result.ok) return;
                    void services.shareTextFile(
                      `${(project?.title ?? t('workbench.notesFallback')).slice(0, 20)}-notes.md`,
                      result.value.markdown,
                      'text/markdown',
                    );
                  });
              }}
            >
              <Text className="text-sm text-ink dark:text-ink-night">{t('workbench.exportMarkdown')}</Text>
            </Pressable>
          ) : null}
          <FlatList
            data={annotations.annotations}
            keyExtractor={(item) => item.id}
            renderItem={({ item }) => {
              const chapter = chapters.find((c) => c.id === item.chapterId);
              return (
                <View className="rounded-xl bg-card px-4 py-3 dark:bg-card-night">
                  <Text className="text-sm text-ink dark:text-ink-night" numberOfLines={3}>
                    {chapter ? chapter.title : t('workbench.chapterFallback')}
                  </Text>
                  {item.note.length > 0 ? (
                    <Text className="mt-1 text-xs text-muted dark:text-muted-night" numberOfLines={4}>
                      {t('workbench.noteLine', { text: item.note })}
                    </Text>
                  ) : (
                    <Text className="mt-1 text-xs text-faint" numberOfLines={2}>
                      {t('workbench.underlineLine', { count: item.endOffset - item.startOffset })}
                    </Text>
                  )}
                  <View className="mt-2 flex-row gap-2">
                    <Pressable
                      accessibilityRole="button"
                      className="rounded-md bg-raised px-2 py-1 dark:bg-card-night"
                      onPress={() => {
                        setHighlightRange(null);
                        void openChapter(item.chapterId, item.startOffset);
                      }}
                    >
                      <Text className="text-xs text-muted dark:text-ink-night">{t('workbench.jump')}</Text>
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      className="rounded-md bg-raised px-2 py-1 dark:bg-card-night"
                      onPress={() => setDialog({ kind: 'edit-note', title: t('workbench.editNoteTitle'), annotationId: item.id, initial: item.note })}
                    >
                      <Text className="text-xs text-muted dark:text-ink-night">{item.note.length > 0 ? t('workbench.editNote') : t('workbench.writeNote')}</Text>
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      className="rounded-md bg-danger-soft px-2 py-1 dark:bg-danger-nightsoft"
                      onPress={() =>
                        Alert.alert(t('common.delete'), t('annotations.deleteNoteConfirm'), [
                          { text: t('common.cancel'), style: 'cancel' },
                          { text: t('common.delete'), style: 'destructive', onPress: () => void annotations.remove(item.id) },
                        ])
                      }
                    >
                      <Text className="text-xs text-danger dark:text-danger-night">{t('common.delete')}</Text>
                    </Pressable>
                  </View>
                </View>
              );
            }}
            ItemSeparatorComponent={() => <View className="h-2" />}
            ListEmptyComponent={
              <View className="items-center py-16">
                <Text className="text-center text-sm text-muted dark:text-muted-night">
                  {t('workbench.notesEmpty')}
                </Text>
              </View>
            }
          />
        </View>
      ) : null}

      {catalogView === 'search' ? (
        <View className="mt-3 flex-1">
          <View className="flex-row gap-2">
            <TextInput
              className="flex-1 rounded-xl bg-raised px-3 py-2 text-sm text-ink dark:bg-card-night dark:text-ink-night"
              placeholder={t("workbench.searchPlaceholder")}
              placeholderTextColor="#8C8272"
              value={searchInput}
              onChangeText={setSearchInput}
              onSubmitEditing={() => void bookSearch.search(searchInput)}
              returnKeyType="search"
            />
            <Pressable accessibilityRole="button"
              className="rounded-xl bg-accent px-4 py-2 active:bg-accent-deep"
              disabled={bookSearch.busy || searchInput.trim().length === 0}
              onPress={() => void bookSearch.search(searchInput)}
            >
              <Text className="text-sm font-semibold text-white">{bookSearch.busy ? t('workbench.searching') : t('workbench.searchButton')}</Text>
            </Pressable>
          </View>
          {bookSearch.error ? (
            <Text className="mt-2 rounded-lg bg-danger-soft p-3 text-sm text-danger dark:bg-danger-nightsoft dark:text-danger-night">
              {bookSearch.error}
            </Text>
          ) : null}
          {bookSearch.results !== null && bookSearch.results.length === 0 ? (
            <Text className="mt-6 text-center text-sm text-muted dark:text-muted-night">
              {t('workbench.searchEmpty', { query: searchInput.trim() })}
            </Text>
          ) : null}
          <FlatList
            className="mt-3"
            data={bookSearch.results ?? []}
            keyExtractor={(item, index) => `${item.chapterId}-${item.charOffset}-${index}`}
            renderItem={({ item }) => (
              <Pressable accessibilityRole="button"
                className="rounded-xl bg-card px-4 py-3 dark:bg-card-night"
                onPress={() => {
                  const length = searchInput.trim().length;
                  setHighlightRange({ start: item.charOffset, end: item.charOffset + length });
                  void openChapter(item.chapterId, item.charOffset);
                }}
              >
                <Text className="text-xs text-muted dark:text-muted-night" numberOfLines={1}>
                  {item.chapterTitle}
                </Text>
                <Text className="mt-1 text-sm text-ink dark:text-ink-night" numberOfLines={2}>
                  {item.excerpt}
                </Text>
              </Pressable>
            )}
            ItemSeparatorComponent={() => <View className="h-2" />}
          />
        </View>
      ) : null}

      <EditDialog
        visible={dialog !== null}
        title={dialog?.title ?? ''}
        initialValue={dialog?.initial ?? ''}
        keyboardType={dialog?.kind === 'rename' || dialog?.kind === 'note-annotation' || dialog?.kind === 'edit-note' ? 'default' : 'numeric'}
        preview={
          dialog && (dialog.kind === 'split' || dialog.kind === 'boundary')
            ? (value) => {
                const offset = Number.parseInt(value, 10);
                const relative = Number.isFinite(offset) ? offset - dialog.chapterStart : Number.NaN;
                if (!Number.isFinite(relative) || relative <= 0 || relative >= dialog.chapterText.length) {
                  return (
                    <Text className="text-xs text-muted dark:text-muted-night">
                      {t('workbench.splitPreviewRange')}
                    </Text>
                  );
                }
                const { before, after } = splitPreviewSlice(dialog.chapterText, relative);
                return (
                  <View className="rounded-lg bg-raised px-2 py-1.5 dark:bg-raised-night">
                    <Text className="text-xs leading-4 text-ink dark:text-ink-night">
                      {before}
                      <Text className="font-semibold text-accent dark:text-accent-night"> ◆ </Text>
                      {after}
                    </Text>
                  </View>
                );
              }
            : undefined
        }
        onConfirm={(value) => {
          if (!dialog) return;
          if (dialog.kind === 'rename') {
            void library.rename(dialog.chapterId, value);
          } else if (dialog.kind === 'note-annotation') {
            void annotations
              .add(current!.chapter.id, dialog.range.start, dialog.range.end, value)
              .then((result) => {
                if (result.ok) setLongPressRange(null);
                else Alert.alert(t('workbench.noteSaveFailed'), result.error.message);
              });
          } else if (dialog.kind === 'edit-note') {
            void annotations.setNote(dialog.annotationId, value);
          } else if (dialog.kind === 'split') {
            const offset = Number.parseInt(value, 10);
            if (!Number.isFinite(offset)) library.setError(t('workbench.invalidSplit'));
            else void library.splitAt(dialog.chapterId, offset);
          } else if (dialog.kind === 'boundary') {
            const offset = Number.parseInt(value, 10);
            if (!Number.isFinite(offset)) library.setError(t('workbench.invalidBoundary'));
            else void library.moveBoundary(dialog.chapterId, offset);
          }
        }}
        onClose={() => setDialog(null)}
      />

      {/* 右侧抽屉（issue #65）：顶栏入口与制作功能统一收纳，正文区只留目录/书签/笔记/搜索 */}
      <SideDrawer side="right" open={drawerOpen} onClose={() => setDrawerOpen(false)}>
        {drawerEntry({
          icon: 'headset-outline',
          label: playingThisBook ? t('reader.pause') : t('workbench.listenBook'),
          active: playingThisBook || pausedThisBook,
          onPress: () => {
            setDrawerOpen(false);
            if (playingThisBook) void playback.pause();
            else if (pausedThisBook) void playback.resume();
            else if (chapters.length > 0) playWithAlert(chapters[0].id);
          },
        })}
        {drawerEntry({
          icon: 'people-outline',
          label: t('workbench.characters'),
          onPress: () => {
            setDrawerOpen(false);
            router.push({ pathname: '/project/[id]/characters', params: { id: projectId } });
          },
        })}
        {drawerEntry({
          icon: 'chatbubble-ellipses-outline',
          label: t('workbench.assistant'),
          onPress: () => {
            setDrawerOpen(false);
            setView('assistant');
          },
        })}
        {drawerEntry({
          icon: 'document-text-outline',
          label: t('workbench.resplit'),
          onPress: () => {
            setDrawerOpen(false);
            handleResplit();
          },
        })}
        {drawerEntry({
          icon: 'mic-outline',
          label: `${t('workbench.dialogueVoices')} · ${dialogueVoices ? t('common.on') : t('common.off')}`,
          active: dialogueVoices,
          onPress: () => {
            const next = !dialogueVoices;
            setDialogueVoices(next);
            void services.settings.setSetting(`dialogue-voices:${projectId}`, next ? 'on' : 'off');
          },
        })}
      </SideDrawer>

      {/* 章节操作面板（issue #130）：主操作直达，编辑类二级 */}
      <ActionSheet
        visible={chapterMenu !== null}
        title={chapterMenu?.title}
        items={chapterMenuItems}
        onClose={() => setChapterMenu(null)}
      />
      <ActionSheet
        visible={chapterEditMenu !== null}
        title={chapterEditMenu?.title}
        items={chapterEditMenuItems}
        onClose={() => setChapterEditMenu(null)}
      />

      {/* 非阻塞反馈浮层（issue #131）：生成启动/完成等正向时刻不再打断 */}
      <Toast message={toastMsg} onDone={() => setToastMsg(null)} />
    </View>
  );
}

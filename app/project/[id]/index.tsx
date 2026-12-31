import * as Clipboard from 'expo-clipboard';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useColorScheme ,
  ActivityIndicator,
  Alert,
  FlatList,
  Pressable,
  RefreshControl,
  Text,
  TextInput,
  View,
} from 'react-native';

import { ActionSheet, type ActionSheetItem } from '@/components/action-sheet';
import { inlineColor } from '@/domain/palette';
import { AssistantView } from '@/components/workbench/assistant-view';
import { EditDialog } from '@/components/edit-dialog';
import { SideDrawer } from '@/components/side-drawer';
import { SmoothProgressBar } from '@/components/workbench/progress-bar';
import { ReaderView, type HighlightRange, type ReaderBookmark } from '@/components/workbench/reader-view';
import { Toast } from '@/components/toast';
import { errorMessage, type Result } from '@/domain/result';
import type { OffsetMap } from '@/domain/replacement';
import { useAnnotations } from '@/hooks/use-annotations';
import { useAssistant } from '@/hooks/use-assistant';
import { useBookSearch } from '@/hooks/use-book-search';
import { useBookmarks } from '@/hooks/use-bookmarks';
import { useGeneration } from '@/hooks/use-generation';
import { useLibrary } from '@/hooks/use-library';
import { useListeningSession } from '@/hooks/use-listening-session';
import { useReaderPreferences } from '@/hooks/use-reader-preferences';
import { useCharacters } from '@/hooks/use-characters';
import { useProject } from '@/hooks/use-project';
import { useServices } from '@/container';
import { useI18n } from '@/hooks/use-i18n';
import { splitPreviewSlice } from '@/domain/split';
import { selectionStaleForChapter } from '@/domain/annotations';
import { createReadingSessionTracker, type ReadingSessionTracker } from '@/domain/reading-session';
import { type Paragraph } from '@/domain/source';
import type { Chapter } from '@/domain/types';

export default function ProjectWorkbenchScreen() {
  const params = useLocalSearchParams<{ id: string }>();
  const projectId = params.id;
  const colorScheme = useColorScheme();
  const { project, loading, notFound, error: projectError, refresh: refreshProject, apply: applyProject } = useProject(projectId);
  const services = useServices();
  const { t } = useI18n();
  const library = useLibrary(projectId, project?.revision ?? -1, applyProject);
  const generation = useGeneration(projectId);
  const bookVoices = useCharacters(projectId);
  const router = useRouter();

  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const startGenerationAlertRef = useRef<(chapterId: string) => void>(() => undefined);
  const {
    playback,
    resumeListening,
    setResumeListening,
    playWithAlert,
    resumeListeningChapter,
    sleepLabel,
    cycleSleep,
  } = useListeningSession(projectId, {
    onPlaybackMissing: (chapterId) => startGenerationAlertRef.current(chapterId),
    onResumeOpenChapter: (chapterId) => void openChapterRef.current(chapterId, 0),
    onToast: setToastMsg,
  });
  const assistant = useAssistant(projectId);
  const bookmarks = useBookmarks(projectId);
  const annotations = useAnnotations(projectId);
  const focusedOnce = useRef(false);
  const refreshLibrary = library.refresh;
  const refreshVoices = bookVoices.refresh;
  const refreshBookmarks = bookmarks.refresh;
  const refreshAnnotations = annotations.refresh;

  // 从角色中心/审阅页返回时目录、来源、revision 可能已被改动，重新聚焦即对齐
  useFocusEffect(
    useCallback(() => {
      if (!focusedOnce.current) {
        focusedOnce.current = true;
        return;
      }
      void refreshProject();
      void refreshLibrary();
      void refreshVoices();
      void refreshBookmarks();
      void refreshAnnotations();
    }, [refreshProject, refreshLibrary, refreshVoices, refreshBookmarks, refreshAnnotations]),
  );
  const [longPressRange, setLongPressRange] = useState<{ start: number; end: number } | null>(null);
  // 服务内部错误（等待超时/自动连播失败）以非阻塞 toast 透出（A4/A5）
  useEffect(() => {
    const message = playback.state.error;
    if (!message) return;
    setToastMsg(message);
    playback.clearError();
  }, [playback.state.error, playback.clearError]);
  // issue #258：generation / characters 的失败此前 void 丢弃且错误字段无人渲染——统一 toast 透出
  const toastOnFailure = useCallback((result: Result<unknown> | undefined) => {
    if (result && !result.ok) setToastMsg(result.error.message);
  }, []);
  const [chapterMenu, setChapterMenu] = useState<Chapter | null>(null);
  const [chapterEditMenu, setChapterEditMenu] = useState<Chapter | null>(null);
  // 已生成章节表（issue #130）：任务 done 时落一次设置键，目录行据此显示状态点
  const [audioDone, setAudioDone] = useState<Record<string, true>>({});
  const bookSearch = useBookSearch(projectId);
  const [view, setView] = useState<'chapters' | 'reader' | 'assistant'>('chapters');
  const {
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
    wordKaraoke,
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
  } = useReaderPreferences(projectId, view, services);
  const [highlightRange, setHighlightRange] = useState<HighlightRange | null>(null);
  const [catalogView, setCatalogView] = useState<'chapters' | 'bookmarks' | 'notes' | 'search'>('chapters');
  const [searchInput, setSearchInput] = useState('');
  const [assistantInput, setAssistantInput] = useState('');
  // 右侧抽屉（issue #65）：角色中心/助手/听书/制作入口统一收纳，顶栏只留「···」
  const [drawerOpen, setDrawerOpen] = useState(false);
  // 阅读器右侧抽屉（issue #90）：··· 改开更多菜单，角色中心/助手从阅读器可达
  const [readerDrawerOpen, setReaderDrawerOpen] = useState(false);
  // 目录左侧抽屉（issue #94）：底栏「目录」从左滑出章节列表
  const [current, setCurrent] = useState<{
    chapter: Chapter;
    chapterText: string;
    paragraphs: Paragraph[];
    offsetMap: OffsetMap;
  } | null>(null);
  const [pendingOffset, setPendingOffset] = useState(0);
  /** 显式跳转序号（issue #206）：openChapter 每次调用自增，同章跳转靠它通知阅读器重新定位 */
  const [jumpToken, setJumpToken] = useState(0);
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
  /** 最近一次阅读位置（章节 + 展示坐标 + 该章偏移映射），离开/切章时绕过节流补写一次（issue #202） */
  const latestPositionRef = useRef<{
    chapterId: string;
    charOffset: number;
    offsetMap: OffsetMap;
  } | null>(null);

  // 阅读会话统计（v0.10.0）：进入阅读计时，离开/切视图结算时长与字数
  // issue #244：字数改用按章累加的 tracker——切章时结算本章净前进量，不再拿两次全书偏移相减
  const readerSessionRef = useRef<{ at: number; chars: ReadingSessionTracker } | null>(null);
  const lastKnownOffsetRef = useRef(0);
  useEffect(() => {
    if (view === 'reader') {
      const chars = createReadingSessionTracker();
      chars.start(lastKnownOffsetRef.current);
      readerSessionRef.current = { at: Date.now(), chars };
      return () => {
        const session = readerSessionRef.current;
        if (!session) return;
        const durationMs = Date.now() - session.at;
        const charsRead = session.chars.finish();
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
    void services.reading.restorePosition(projectId, library.chapters).then((position) => {
      if (!position) return;
      // 音频断点优先作为「继续收听」入口；不影响文本阅读位置的恢复逻辑
      if (position.audioSegmentOrdinal !== undefined) {
        setResumeListening({
          chapterId: position.chapterId,
          segmentOrdinal: position.audioSegmentOrdinal,
          offsetMs: position.audioOffsetMs ?? 0,
        });
      }
      if (position.charOffset === 0) return; // 无历史位置/在开头 → 停留目录
      void openChapterRef.current(position.chapterId, position.charOffset);
    });
     
  }, [library.chapters, restored, projectId, services]);

  const openChapter = useCallback(
    async (chapterId: string, charOffset = 0) => {
      // 切章前补写旧章最后位置（issue #202）：节流窗口内的最后一次进度不能丢
      const previous = latestPositionRef.current;
      if (previous && previous.chapterId !== chapterId) {
        lastSaveRef.current = 0;
        void services.reading.savePosition(
          projectId,
          previous.chapterId,
          previous.offsetMap.toSource(previous.charOffset),
        );
      }
      let result: Awaited<ReturnType<typeof services.reading.getChapterText>>;
      try {
        result = await services.reading.getChapterText(projectId, chapterId);
      } catch (error) {
        // issue #284：源文件缺失等读取异常会 throw——调用点全是 void openChapter(...)，不接就成未处理拒绝
        setToastMsg(errorMessage(error));
        return;
      }
      if (!result.ok) {
        // issue #284：library.error 只在目录视图渲染——阅读器内跳章/书签失败必须走三视图均挂载的 Toast（#276）
        toastOnFailure(result);
        return;
      }
      setCurrent({
        chapter: result.value.chapter,
        chapterText: result.value.chapterText,
        paragraphs: result.value.paragraphs,
        offsetMap: result.value.offsetMap,
      });
      // issue #224：搜索高亮是全书偏移——若目标章已不包含它（从目录/继续收听等入口切走），
      // 必须清掉，否则旧章偏移会被错映到新章；同章内搜索结果跳转则保留
      const chapterStart = result.value.chapter.startOffset;
      const chapterEnd = result.value.chapter.endOffset;
      setHighlightRange((prev) =>
        prev && prev.start >= chapterStart && prev.end <= chapterEnd ? prev : null,
      );
      // 落库偏移是原文坐标，阅读器用展示坐标（B1）
      const displayOffset = result.value.offsetMap.toDisplay(charOffset);
      setPendingOffset(displayOffset);
      setJumpToken((n) => n + 1);
      // issue #210：切章/跳转后旧选区（全书偏移）失效，必须清掉——否则操作条跨章残留，
      // 划线/笔记会把旧章偏移套到新章 offsetMap 上、复制会从新章切片
      setLongPressRange(null);
      // 阅读统计基点随切章重置（issue #32）：否则 charsRead = 跨章全书偏移差，字数统计虚高
      // issue #244：切章时先结算旧章净前进量（tracker.switchChapter），再以新章起点为基点
      readerSessionRef.current?.chars.switchChapter(displayOffset);
      lastKnownOffsetRef.current = displayOffset;
      setCurrentOffset(displayOffset);
      latestPositionRef.current = {
        chapterId,
        charOffset: displayOffset,
        offsetMap: result.value.offsetMap,
      };
      setView('reader');
    },
    [projectId, services, toastOnFailure],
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
  startGenerationAlertRef.current = startGenerationAlert;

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
        {
          key: 'preview',
          label: t('workbench.previewFirst'),
          icon: 'play-outline',
          // A10：试听同样带锁屏元数据（章节名 + 书名），通勤锁屏可辨内容
          onPress: () =>
            void generation.preview(chapterMenu.id, { title: chapterMenu.title, artist: project?.title }).then(toastOnFailure),
        },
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
    () =>
      current
        ? annotations.annotations
            .filter((a) => a.chapterId === current.chapter.id)
            .map((a) => ({
              id: a.id,
              start: Math.min(current.offsetMap.toDisplay(a.startOffset), current.offsetMap.toDisplay(a.endOffset)),
              end: Math.max(current.offsetMap.toDisplay(a.startOffset), current.offsetMap.toDisplay(a.endOffset)),
            }))
        : [],
    [annotations.annotations, current],
  );
  /**
   * 书签列表（v0.19.0 阅读器底栏入口）：补上章节标题，供阅读器直接展示。
   * issue #206：charOffset 保持原文（落库）坐标——点击后走 openChapter 统一 toDisplay；
   * 此前同章书签先转成展示坐标再被 openChapter 当原文坐标二次转换，净化规则下会错位。
   */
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
      // issue #210 兜底：选区已跨出当前章（理论上 openChapter 已清）→ 丢弃并清掉，绝不对错章落标注
      if (selectionStaleForChapter(longPressRange, current.chapter)) {
        setLongPressRange(null);
        return;
      }
      if (kind === 'copy') {
        // 选区是全书偏移，chapterText 是章内切片：先减章节基址（issue #200）
        const base = current.chapter.startOffset;
        void Clipboard.setStringAsync(
          current.chapterText.slice(
            Math.max(0, longPressRange.start - base),
            Math.max(0, longPressRange.end - base),
          ),
        );
        setLongPressRange(null);
        return;
      }
      if (kind === 'underline') {
        const start = current.offsetMap.toSource(longPressRange.start);
        const end = current.offsetMap.toSource(longPressRange.end);
        void annotations
          .add(current.chapter.id, start, end, '')
          .then((result) => {
            // 失败保留选区并提示（issue #33）：静默关闭会让用户误以为已保存
            if (result.ok) setLongPressRange(null);
            else Alert.alert(t('workbench.underlineFailed'), result.error.message);
          });
        return;
      }
      // 笔记：对话框输入后写入
      setDialog({
        kind: 'note-annotation',
        title: t('workbench.writeNoteTitle'),
        range: {
          start: current.offsetMap.toSource(longPressRange.start),
          end: current.offsetMap.toSource(longPressRange.end),
        },
        initial: '',
      });
    },
    [annotations, current, longPressRange],
  );

  // 本章剩余时长预估（v0.11.0）：听读按当前倍速语速（≈4.2 字/秒@1×），阅读按 500 字/分
  const [currentOffset, setCurrentOffset] = useState(0);
  const chapterEta = useMemo(() => {
    if (!current) return null;
    // issue #274：chapter.endOffset 是原文全书偏移，currentOffset 是展示偏移——
    // 必须经 offsetMap.toDisplay 换算（#200 把 offsetMap 升格为全书映射后此处漏改）
    const remaining = Math.max(0, current.offsetMap.toDisplay(current.chapter.endOffset) - currentOffset);
    if (remaining === 0) return null;
    const listening = playback.state.chapterId === current.chapter.id && playback.state.status === 'playing';
    const minutes = listening
      ? remaining / (4.2 * playback.state.rate * 60)
      : remaining / 500;
    return t('workbench.remainingMinutes', { minutes: Math.max(1, Math.ceil(minutes)) });
  }, [current, currentOffset, playback.state.chapterId, playback.state.status, playback.state.rate]);

  const saveReadingPosition = useCallback(
    (chapterId: string, charOffset: number) => {
      if (current) latestPositionRef.current = { chapterId, charOffset, offsetMap: current.offsetMap };
      const now = Date.now();
      if (now - lastSaveRef.current < 1500) return; // 节流
      lastSaveRef.current = now;
      const sourceOffset = current?.offsetMap.toSource(charOffset) ?? charOffset;
      void services.reading.savePosition(projectId, chapterId, sourceOffset);
    },
    [current, projectId, services],
  );

  /** 当前位置是否已收藏（issue #208）：顶栏书签图标据此显示实心 */
  const bookmarkedHere = useMemo(
    () =>
      current !== null &&
      bookmarks.bookmarks.some(
        (bookmark) =>
          bookmark.chapterId === current.chapter.id &&
          bookmark.charOffset === current.offsetMap.toSource(currentOffset),
      ),
    [bookmarks.bookmarks, current, currentOffset],
  );

  // 读到的位置变化（滚动顶边段 / 翻页页首）：统计基点 + ETA + 节流落库
  const handleReaderOffset = useCallback(
    (charOffset: number) => {
      if (!current) return;
      lastKnownOffsetRef.current = charOffset;
      // issue #244：同章阅读位置推进，交给统计 tracker 累计（切章时由 openChapter 结算）
      readerSessionRef.current?.chars.update(charOffset);
      setCurrentOffset(charOffset);
      saveReadingPosition(current.chapter.id, charOffset);
    },
    [current, saveReadingPosition],
  );

  // 离开阅读视图（返回目录 / 切助手视图 / 卸载页面）时绕过节流补写最后位置（issue #202）
  useEffect(() => {
    if (view !== 'reader') return;
    return () => {
      const latest = latestPositionRef.current;
      if (!latest) return;
      lastSaveRef.current = 0;
      void services.reading.savePosition(
        projectId,
        latest.chapterId,
        latest.offsetMap.toSource(latest.charOffset),
      );
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view]);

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
        <Text className="text-base text-ink dark:text-ink-night">
          {projectError ?? t('workbench.missingBook')}
        </Text>
        <Pressable accessibilityRole="button" className="rounded-xl bg-accent px-4 py-2" onPress={() => router.back()}>
          <Text className="font-semibold text-white">{t('workbench.backToShelf')}</Text>
        </Pressable>
      </View>
    );
  }

  // ------------------------------------------------------------------ 正文视图
  // ------------------------------------------------------------------ 右侧抽屉
  const inkColor = inlineColor('ink', colorScheme);
  const accentColor = inlineColor('accent', colorScheme);
  const placeholderColor = inlineColor('muted', colorScheme);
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
      <Ionicons name={params.icon} size={18} color={params.active ? accentColor : inkColor} />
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
        jumpToken={jumpToken}
        highlightOffset={
          // issue #220：segmentStartOffset 是原文（落库）偏移，阅读器页面/段落都是展示偏移，
          // 与 highlightRange / wordHighlight 同口径——必须经 offsetMap.toDisplay 转换
          playback.state.chapterId === current.chapter.id && playback.state.segmentStartOffset !== null
            ? current.offsetMap.toDisplay(playback.state.segmentStartOffset)
            : null
        }
        highlightRange={
          highlightRange && current
            ? {
                start: current.offsetMap.toDisplay(highlightRange.start),
                end: current.offsetMap.toDisplay(highlightRange.end),
              }
            : highlightRange
        }
        playingThisChapter={playback.state.chapterId === current.chapter.id}
        playbackStatus={playback.state.status}
        playbackRate={playback.state.rate}
        segmentIndex={playback.state.segmentIndex}
        pendingSegmentIndex={playback.state.pendingSegmentIndex}
        segmentCount={playback.state.segmentCount}
        chapterIndex={Math.max(chapterIndex, 0)}
        chapterCount={chapters.length}
        getChapterTitle={getChapterTitle}
        hasPrevChapter={chapterIndex > 0}
        hasNextChapter={chapterIndex >= 0 && chapterIndex < chapters.length - 1}
        onPrevChapter={() => goChapterDelta(-1)}
        onNextChapter={() => goChapterDelta(1)}
        onSeekChapter={seekChapter}
        onVisibleCharOffset={handleReaderOffset}
        onBack={() => {
          setHighlightRange(null);
          setLongPressRange(null);
          setView('chapters');
        }}
        onPause={() => void playback.pause().then(toastOnFailure)}
        onResume={() => void playback.resume().then(toastOnFailure)}
        onCycleRate={() => {
          const rates = [0.8, 1.0, 1.2, 1.5, 2.0];
          const next = rates[(rates.indexOf(playback.state.rate) + 1) % rates.length];
          void playback.setRate(next).then(toastOnFailure);
        }}
        onSelectFontSize={selectFontSize}
        onSelectLineSpacing={selectLineSpacing}
        onSelectParagraphSpacing={selectParagraphSpacing}
        onToggleIndent={toggleIndent}
        onToggleJustify={toggleJustify}
        onSelectMargin={selectMargin}
        onSelectTheme={selectTheme}
        onBrightnessChange={changeBrightness}
        onToggleEyeCare={toggleEyeCare}
        onToggleMode={toggleReaderMode}
        onSelectPageTurnStyle={selectPageTurnStyle}
        onPageChange={handleReaderOffset}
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
        onCycleAutoScroll={cycleAutoScroll}
        /* 章内收听进度（A11）：把 0..1 进度换成章内字符偏移区间，松手定位到段内 */
        progressMin={current.chapter.startOffset}
        progressMax={current.chapter.endOffset}
        progressValue={Math.round(
          current.chapter.startOffset +
            playback.state.chapterProgress * (current.chapter.endOffset - current.chapter.startOffset),
        )}
        onSeekProgress={(offset) => void playback.seekToChapterOffset(current.chapter.id, offset).then(toastOnFailure)}
        segmentPositionMs={playback.state.segmentPositionMs}
        segmentDurationMs={playback.state.segmentDurationMs}
        onScrollTap={toggleAutoScrollPause}
        annotations={annotationRanges}
        wordHighlight={
          wordKaraoke && playback.state.wordHighlight && current
            ? {
                start: current.offsetMap.toDisplay(playback.state.wordHighlight.start),
                end: current.offsetMap.toDisplay(playback.state.wordHighlight.end),
              }
            : null
        }
        longPressRange={longPressRange}
        onLongPressText={setLongPressRange}
        onAnnotate={handleAnnotate}
        onDeleteAnnotation={(annotationId) => void annotations.remove(annotationId).then(toastOnFailure)}
        fontFamily={readerFontFamily}
        onSelectFontFamily={selectFontFamily}
        chapterEta={chapterEta}
        sleepLabel={sleepLabel}
        onCycleSleep={() => void cycleSleep()}
        volumeEvent={volumeEvent}
        playPageSound={playPageSound}
        immersive={immersive}
        onAddBookmark={() => {
          // 当前偏移：openChapter 初始化为恢复点，滚动模式由 onVisibleCharOffset 持续更新，
          // 翻页模式由 onPageChange 更新（issue #202：不再用只在翻页路径写入的旧值）
          const offset = currentOffset;
          // 偏移是全书坐标，摘录从章内切片取：减章节基址（issue #200）
          const base = current.chapter.startOffset;
          const local = Math.max(0, offset - base);
          const excerpt = current.chapterText.slice(local, local + 20);
          // issue #208：添加结果给非阻塞反馈（added / exists），不再静默
          void bookmarks
            .add(current.chapter.id, current.offsetMap.toSource(offset), excerpt)
            .then((result) => {
              if (!result.ok) return;
              setToastMsg(
                t(result.value === 'added' ? 'reader.bookmarkAdded' : 'reader.bookmarkExists'),
              );
            });
        }}
        bookmarkedHere={bookmarkedHere}
        bookmarks={readerBookmarks}
        onOpenBookmark={(bookmark) => {
          setHighlightRange(null);
          void openChapter(bookmark.chapterId, bookmark.charOffset);
        }}
        onDeleteBookmark={(bookmarkId) => void bookmarks.remove(bookmarkId).then(toastOnFailure)}
        onOpenDrawer={() => setReaderDrawerOpen(true)}
        catalogChapters={chapters.map((c) => ({ id: c.id, title: c.title }))}
        catalogIndex={Math.max(chapterIndex, 0)}
        onSeekCatalogChapter={seekChapter}
        narratorVoiceName={bookVoices.voiceName(bookVoices.narratorBinding?.voiceId ?? null)}
        narratorVoiceId={bookVoices.narratorBinding?.voiceId ?? null}
        voices={bookVoices.voices}
        voicesRefreshing={bookVoices.busy}
        onRefreshVoices={() => void bookVoices.refreshVoices().then(toastOnFailure)}
        onPickNarratorVoice={(voiceId) =>
          void bookVoices.bindNarrator(voiceId).then((result) => {
            if (!result?.ok) {
              toastOnFailure(result);
              return;
            }
            void generation.start(current.chapter.id).then((gen) => {
              if (gen?.ok) setToastMsg(t('workbench.generateStarted'));
              else toastOnFailure(gen);
            });
          })}
        onPreviewVoice={(voiceId) =>
          void generation.previewVoice(voiceId, {
            title: t('voices.previewTitle', { voice: bookVoices.voiceName(voiceId) ?? voiceId }),
            artist: project?.title,
          }).then(toastOnFailure)}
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
            if (listeningHere) void playback.pause().then(toastOnFailure);
            else if (pausedHere) void playback.resume().then(toastOnFailure);
            else playWithAlert(current.chapter.id);
          },
        })}
        {resumeListening
          ? drawerEntry({
              icon: 'headset-outline',
              label: t('workbench.resumeListening'),
              onPress: () => {
                setReaderDrawerOpen(false);
                resumeListeningChapter();
              },
            })
          : null}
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
            // 不清选区：助手要读取选区作为提问范围（assistant-view 的 selectionScope）
            setView('assistant');
          },
        })}
      </SideDrawer>
      {/* issue #208：阅读视图也要挂 Toast——书签添加/已存在的反馈在此视图内触发 */}
      <Toast message={toastMsg} onDone={() => setToastMsg(null)} />
      </View>
    );
  }

  // ------------------------------------------------------------------ 助手视图
  if (view === 'assistant') {
    return (
      <View className="flex-1">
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
        {/* issue #276：助手视图此前未挂 Toast——playback.state.error 订阅会 setToastMsg 后立刻 clearError，
            消息无处展示且状态被清空（永久丢失）；后台任务完成 toast 也延后到离开助手才补播 */}
        <Toast message={toastMsg} onDone={() => setToastMsg(null)} />
      </View>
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
                onPress={() => void generation.retry(generation.progress!.jobId).then(toastOnFailure)}
              >
                <Text className="text-xs font-semibold text-white">{t('workbench.retryMissing')}</Text>
              </Pressable>
            ) : null}
            {generation.progress.status === 'done' ? (
              <Pressable accessibilityRole="button"
                className="rounded-lg bg-raised px-3 py-1.5 dark:bg-raised-night"
                disabled={generation.busy}
                onPress={() => void generation.exportChapter(generation.progress!.chapterId).then(toastOnFailure)}
              >
                <Text className="text-xs text-ink dark:text-ink-night">{t('workbench.exportMp3')}</Text>
              </Pressable>
            ) : null}
            {generation.progress.status === 'running' || generation.progress.status === 'pending' ? (
              <Pressable accessibilityRole="button"
                className="rounded-lg bg-raised px-3 py-1.5 dark:bg-card-night"
                onPress={() => void generation.cancel(generation.progress!.jobId).then(toastOnFailure)}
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
            // issue #240：离开搜索页签清掉旧结果/空态/错误，回来是干净的空搜索页
            onPress={() => {
              setCatalogView(key);
              if (key !== 'search') bookSearch.clear();
            }}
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
                  <View className="h-1.5 w-1.5 rounded-full bg-ok dark:bg-ok-night" />
                  <Text className="text-[10px] text-ok dark:text-ok-night">{t('workbench.audioDone')}</Text>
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
                <Text className="mt-1 text-xs text-faint dark:text-faint-night">
                  {new Date(item.createdAt).toLocaleString()}
                </Text>
              </Pressable>
              <Pressable accessibilityRole="button"
                className="mt-2 self-start rounded-md bg-danger-soft px-2 py-1 dark:bg-danger-nightsoft"
                onPress={() =>
                  Alert.alert(t('common.delete'), t('annotations.deleteBookmarkConfirm'), [
                    { text: t('common.cancel'), style: 'cancel' },
                    { text: t('common.delete'), style: 'destructive', onPress: () => void bookmarks.remove(item.id).then(toastOnFailure) },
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
              onPress={() =>
                void services.annotations
                  .exportMarkdownAndShare(projectId, project?.title ?? t('workbench.notesFallback'))
                  .then(toastOnFailure)
              }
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
                    <Text className="mt-1 text-xs text-faint dark:text-faint-night" numberOfLines={2}>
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
                      <Text className="text-xs text-muted dark:text-muted-night">{t('workbench.jump')}</Text>
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      className="rounded-md bg-raised px-2 py-1 dark:bg-card-night"
                      onPress={() => setDialog({ kind: 'edit-note', title: t('workbench.editNoteTitle'), annotationId: item.id, initial: item.note })}
                    >
                      <Text className="text-xs text-muted dark:text-muted-night">{item.note.length > 0 ? t('workbench.editNote') : t('workbench.writeNote')}</Text>
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      className="rounded-md bg-danger-soft px-2 py-1 dark:bg-danger-nightsoft"
                      onPress={() =>
                        Alert.alert(t('common.delete'), t('annotations.deleteNoteConfirm'), [
                          { text: t('common.cancel'), style: 'cancel' },
                          { text: t('common.delete'), style: 'destructive', onPress: () => void annotations.remove(item.id).then(toastOnFailure) },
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
              placeholderTextColor={placeholderColor}
              value={searchInput}
              onChangeText={(text) => {
                setSearchInput(text);
                // issue #240：输入词变了，旧结果就不再对应当前查询，立即清掉（否则列表/空态还挂着上一次的结果）
                if (text.trim() !== bookSearch.searchedQuery) bookSearch.clear();
              }}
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
              {t('workbench.searchEmpty', { query: bookSearch.searchedQuery })}
            </Text>
          ) : null}
          {/* issue #260：命中超过上限被截断必须告知，不能让用户以为全书只有 100 处命中 */}
          {bookSearch.truncated ? (
            <Text className="mt-2 text-xs text-muted dark:text-muted-night">
              {t('workbench.searchTruncated')}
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
                  // issue #216：高亮长度用「产生这批结果的查询词」，改过输入框也不会错位
                  const length = bookSearch.searchedQuery.length;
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
            // issue #252：与 note-annotation 同口径——失败给 Alert，不能静默关闭
            void annotations.setNote(dialog.annotationId, value).then((result) => {
              if (result && !result.ok) Alert.alert(t('workbench.noteSaveFailed'), result.error.message);
            });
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
            if (playingThisBook) void playback.pause().then(toastOnFailure);
            else if (pausedThisBook) void playback.resume().then(toastOnFailure);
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
          onPress: toggleDialogueVoices,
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

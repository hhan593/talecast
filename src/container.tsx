import { createContext, useContext, type ReactNode } from 'react';
import Constants from 'expo-constants';
import * as Crypto from 'expo-crypto';
import { Platform } from 'react-native';

import { TrackPlayerAudioService } from '@/adapters/audio-track-player';
import { EdgeTtsGateway } from '@/adapters/edge/tts';
import {
  documentPickerBackupFile,
  documentPickerFilePicker,
  sandboxAudioFileStore,
  sandboxSourceFileStore,
  shareTextFile,
  coverFileStore,
} from '@/adapters/files';
import { EXPORTS_DIR_URI, Mp3ChapterExporter } from '@/adapters/audio-export';
import { createOpenAiCompatibleLlmGateway } from '@/adapters/llm/client';
import { createGithubReleaseGateway } from '@/adapters/github-release';
import { createApkInstaller } from '@/adapters/apk-installer';
import { createCrashLogService, installCrashLog } from '@/adapters/crash-log';
import { ScreenOrientationAdapter } from '@/adapters/screen';
import { createSqliteAdapters } from '@/adapters/sqlite';
import { secureStoreKeyStore } from '@/adapters/secure-store';
import { createAnnotationsService } from '@/services/annotations';
import { createAssistantService } from '@/services/assistant';
import { createDialogueAttributionService } from '@/services/dialogue-attribution';
import { createBookmarksService } from '@/services/bookmarks';
import { createJszipEpubDeps } from '@/adapters/epub';
import { coverMime, findCoverPath, opfPathFromContainer, parseEpub } from '@/domain/epub';
import { createChapterEditService } from '@/services/chapter-edits';
import { createSearchService } from '@/services/search';
import { createCharactersService } from '@/services/characters';
import { createGenerationService } from '@/services/generation';
import { createImportService } from '@/services/import';
import { createLibraryQueryService } from '@/services/library-query';
import { createPlaybackService } from '@/services/playback';
import { createProjectsService } from '@/services/projects';
import { createReadingService } from '@/services/reading';
import { createExportService } from '@/services/export';
import { createSettingsService } from '@/services/settings';
import { createUpdateService } from '@/services/update';
import { createStatsService } from '@/services/stats';
import { createBackupService } from '@/services/backup';
import { createSplitReviewService } from '@/services/split-review';
import { createVoicesService } from '@/services/voices';
import { createBindingsService } from '@/services/bindings';

/**
 * 组合根（docs/plan.md 0.1 #13）：唯一的实例化与装配点。
 * 依赖方向：app → hooks → services → domain ← adapters；
 * 本文件依赖所有层但只做装配。组件经 useServices 消费，不直接 import adapters。
 */

function buildServices() {
  const adapters = createSqliteAdapters();

const newCommandId = (): string => Crypto.randomUUID();

class WebNoopAudioPlayer {
  async load() { throw new Error('Web 预览不支持播放，请在 App 中使用'); }
  async play() { throw new Error('Web 预览不支持播放'); }
  async pause() { throw new Error('Web 预览不支持播放'); }
  async seek() { throw new Error('Web 预览不支持播放'); }
  async setRate() { throw new Error('Web 预览不支持播放'); }
  async setVolume(): Promise<void> { /* noop：睡眠渐弱在 Web 退化为直接暂停 */ }
  async getPosition(): Promise<number> { return 0; }
  async getDuration(): Promise<number> { return 0; }
  onProgress(): () => void { return () => undefined; }
  onPlaybackEnd(): () => void { return () => undefined; }
  release(): void { /* noop */ }
}

const edgeTtsGateway = new EdgeTtsGateway();
const llmGateway = createOpenAiCompatibleLlmGateway({
  keyStore: secureStoreKeyStore,
  settingsRepository: adapters.settingsRepository,
});
// 仅原生环境构造 track-player（其 Node 存根会在 server 渲染阶段抛错）
const audioPlayer =
  Platform.OS === 'android' || Platform.OS === 'ios'
    ? new TrackPlayerAudioService({ defaultTitle: 'TaleCast', defaultArtist: '有声书' })
    : new WebNoopAudioPlayer();

const coverStore = coverFileStore;
/** 封面路径读取：顺手完成旧缓存路径 → 持久文档目录的迁移（B3），书架只消费持久 URI */
const resolveCoverPath = async (projectId: string): Promise<string | null> => {
  const stored = await adapters.settingsRepository.get(`cover:${projectId}`);
  if (!stored) return null;
  const durable = await coverStore.ensureDurable(projectId, stored);
  // 旧路径失效：清掉设置键，让书架稳定回退占位封面而不是每次重试读文件
  if (durable !== stored) await adapters.settingsRepository.set(`cover:${projectId}`, durable ?? '');
  return durable;
};

const libraryQuery = createLibraryQueryService({
  libraryRepository: adapters.libraryRepository,
  splitProposalRepository: adapters.splitProposalRepository,
  sourceFileStore: sandboxSourceFileStore,
});

const dialogueAttributionService = createDialogueAttributionService({
  llmGateway,
  settingsRepository: adapters.settingsRepository,
  characterRepository: adapters.characterRepository,
  bindingRepository: adapters.bindingRepository,
  libraryRepository: adapters.libraryRepository,
  sourceFileStore: sandboxSourceFileStore,
});

const generationService = createGenerationService({
  dialogueAttribution: dialogueAttributionService,
  projectRepository: adapters.projectRepository,
  libraryRepository: adapters.libraryRepository,
  libraryQuery,
  sourceFileStore: sandboxSourceFileStore,
  bindingRepository: adapters.bindingRepository,
  characterRepository: adapters.characterRepository,
  generationStore: adapters.generationStore,
  ttsGateway: edgeTtsGateway,
  audioFileStore: sandboxAudioFileStore,
  requestLogRepository: adapters.requestLogRepository,
  receiptStore: adapters.receiptStore,
  settingsRepository: adapters.settingsRepository,
});

const playbackService = createPlaybackService({
  audioPlayer,
  audioFileStore: sandboxAudioFileStore,
  generationStore: adapters.generationStore,
  projectRepository: adapters.projectRepository,
  libraryQuery,
  settingsRepository: adapters.settingsRepository,
  readingStateRepository: adapters.readingStateRepository,
  generationService,
});

const services = {
  projects: createProjectsService({
    projectRepository: adapters.projectRepository,
    receiptStore: adapters.receiptStore,
    coverStore,
    audioGc: {
      listReferencedHashes: () => adapters.generationStore.listReferencedTextHashes(),
      pruneUnreferenced: (referenced) => sandboxAudioFileStore.pruneUnreferenced(referenced),
    },
  }),
  import: createImportService({
    filePicker: documentPickerFilePicker,
    libraryRepository: adapters.libraryRepository,
    sourceFileStore: sandboxSourceFileStore,
    receiptStore: adapters.receiptStore,
    epubParser: {
      parseEpub: (bytes) => parseEpub(createJszipEpubDeps(bytes), bytes),
      extractCover: async (bytes) => {
        const deps = createJszipEpubDeps(bytes);
        const containerXml = await deps.readFile('META-INF/container.xml');
        const opfPath = opfPathFromContainer(containerXml);
        if (!opfPath) return null;
        const opfDir = opfPath.includes('/') ? opfPath.slice(0, opfPath.lastIndexOf('/')) : '';
        const opfXml = await deps.readFile(opfPath);
        const coverPath = findCoverPath(opfXml, opfDir);
        if (!coverPath || !deps.readFileBytes) return null;
        const coverBytes = await deps.readFileBytes(coverPath);
        if (coverBytes.length === 0) return null;
        return { bytes: coverBytes, mime: coverMime(coverPath) };
      },
    },
    coverStore,
    resolveCoverPath,
    settingsRepository: adapters.settingsRepository,
  }),
  libraryQuery,  splitReview: createSplitReviewService({
    projectRepository: adapters.projectRepository,
    libraryRepository: adapters.libraryRepository,
    splitProposalRepository: adapters.splitProposalRepository,
    sourceFileStore: sandboxSourceFileStore,
    receiptStore: adapters.receiptStore,
  }),
  chapterEdits: createChapterEditService({
    projectRepository: adapters.projectRepository,
    libraryRepository: adapters.libraryRepository,
    receiptStore: adapters.receiptStore,
  }),
  reading: createReadingService({
    readingStateRepository: adapters.readingStateRepository,
    libraryQuery,
    settingsRepository: adapters.settingsRepository,
  }),
  voices: createVoicesService({ ttsGateway: edgeTtsGateway, voiceRepository: adapters.voiceRepository }),
  characters: createCharactersService({
    characterRepository: adapters.characterRepository,
    libraryRepository: adapters.libraryRepository,
    sourceFileStore: sandboxSourceFileStore,
    llmGateway,
    requestLogRepository: adapters.requestLogRepository,
    receiptStore: adapters.receiptStore,
  }),
  bindings: createBindingsService({
    bindingRepository: adapters.bindingRepository,
    characterRepository: adapters.characterRepository,
    receiptStore: adapters.receiptStore,
    settingsRepository: adapters.settingsRepository,
    onBindingsChanged: (projectId) => playbackService.handleBindingsChanged(projectId),
  }),
  generation: generationService,
  export: createExportService({
    generationStore: adapters.generationStore,
    exporter: new Mp3ChapterExporter(),
    receiptStore: adapters.receiptStore,
    cacheDirUri: EXPORTS_DIR_URI,
    generationService,
  }),
  settings: createSettingsService({
    settingsRepository: adapters.settingsRepository,
    keyStore: secureStoreKeyStore,
    requestLogRepository: adapters.requestLogRepository,
  }),
  playback: playbackService,
  assistant: createAssistantService({
    assistantRepository: adapters.assistantRepository,
    llmGateway,
    libraryRepository: adapters.libraryRepository,
    sourceFileStore: sandboxSourceFileStore,
    splitProposalRepository: adapters.splitProposalRepository,
  }),
  bookmarks: createBookmarksService({
    bookmarkRepository: adapters.bookmarkRepository,
  }),
  search: createSearchService({
    libraryRepository: adapters.libraryRepository,
    sourceFileStore: sandboxSourceFileStore,
  }),
  stats: createStatsService({ settingsRepository: adapters.settingsRepository }),
  update: createUpdateService({
    gateway: createGithubReleaseGateway('hhan593/talecast'),
    settingsRepository: adapters.settingsRepository,
    currentVersion: Constants.expoConfig?.version ?? '0.0.0',
    apkInstaller: createApkInstaller(),
  }),
  annotations: createAnnotationsService({
    annotationRepository: adapters.annotationRepository,
    libraryRepository: adapters.libraryRepository,
    projectRepository: adapters.projectRepository,
    sourceFileStore: sandboxSourceFileStore,
    receiptStore: adapters.receiptStore,
    share: (file) => shareTextFile(file.name, file.content, file.mimeType),
  }),
  backup: createBackupService({
    projectRepository: adapters.projectRepository,
    bookmarkRepository: adapters.bookmarkRepository,
    annotationRepository: adapters.annotationRepository,
    libraryRepository: adapters.libraryRepository,
    settingsRepository: adapters.settingsRepository,
    share: (file) => shareTextFile(file.name, file.content),
    pickBackupFile: () => documentPickerBackupFile(),
  }),
  screenOrientation: new ScreenOrientationAdapter(),
  crashLog: createCrashLogService(),
  newCommandId,
};

  // 应用启动恢复：中断的生成任务标记失败；倍速偏好恢复（F-1）。
  // 仅原生环境执行（web 端此函数由首次 useServices 触发，无原生模块可用）
  if (Platform.OS === 'android' || Platform.OS === 'ios') {
    installCrashLog();
    void services.generation.recoverInterrupted();
    void services.playback.restoreRate();
    // 启动回收历史删书遗留的孤儿音频（按剩余任务段引用集合，避免内容寻址文件只增不减）
    void services.projects.pruneOrphanAudio();
  }

  // 类组件（ErrorBoundary）无法经 hook 取服务：组合根经全局引用注入**最小载荷**（issue #41）
  (globalThis as { __talecastServices?: Pick<Services, 'crashLog'> }).__talecastServices = {
    crashLog: services.crashLog,
  };

  return services;
}

export type Services = ReturnType<typeof buildServices>;

let _services: Services | null = null;

/** 惰性获取服务（issue #93）：web 端 expo-sqlite worker 异步加载，
 * 模块求值期同步 openDatabase 会崩；首次 useServices 才装配。 */
export function getServices(): Services {
  if (_services === null) {
    _services = buildServices();
  }
  return _services;
}

/** web 预热数据库（issue #93）：等待 expo-sqlite worker 就绪，_layout 的 web 门 await 本方法 */
export async function warmUpDatabaseAsync(): Promise<void> {
  const { openDatabaseAsync } = await import('@/adapters/sqlite/db');
  const db = await openDatabaseAsync();
  await db.closeAsync();
}

const ServicesContext = createContext<Services | null>(null);

export function ServicesProvider({ children }: { children: ReactNode }) {
  return <ServicesContext.Provider value={getServices()}>{children}</ServicesContext.Provider>;
}

export function useServices(): Services {
  const context = useContext(ServicesContext);
  // Provider 外消费（错误边界等）回落到惰性单例，保持既有行为
  return context ?? getServices();
}

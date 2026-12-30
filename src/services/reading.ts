import { splitParagraphs, type Paragraph } from '@/domain/source';
import { applyReplacementsWithMap, deserializeRules, withChapterBase, type OffsetMap } from '@/domain/replacement';
import type { ReadingStateRepository } from '@/domain/ports';
import { errError, ok, type Result } from '@/domain/result';
import type { Chapter } from '@/domain/types';

/**
 * 阅读位置与正文读取（docs/plan.md 4.1.1 / 5.3 播放流程）。
 * 章节集合被采用/撤销/编辑后，落点的章节可能已不存在：回退到第一章（幂等且可预期）。
 */

export interface ReadingDeps {
  readingStateRepository: ReadingStateRepository;
  libraryQuery: import('@/services/library-query').LibraryQueryService;
  /** 净化规则读取（settings 表）；可选——未注入则不做净化 */
  settingsRepository?: import('@/domain/ports').SettingsRepository;
}

export interface ReadingPosition {
  chapterId: string;
  charOffset: number;
  /** 音频断点（A2）：仅当存在可恢复的收听位置时返回 */
  audioSegmentOrdinal?: number;
  audioOffsetMs?: number;
}

export interface ChapterTextResult {
  chapter: Chapter;
  /** 章节正文（解码文本切片） */
  chapterText: string;
  paragraphs: Paragraph[];
  /** B1：展示文本 ↔ 原文偏移换算（未启用净化时为恒等映射） */
  offsetMap: OffsetMap;
}

export function createReadingService(deps: ReadingDeps) {
  return {
    async restorePosition(projectId: string, chapters: Chapter[]): Promise<ReadingPosition | null> {
      if (chapters.length === 0) return null;
      const state = await deps.readingStateRepository.get(projectId);
      if (!state || state.chapterId === null) {
        return { chapterId: chapters[0].id, charOffset: 0 };
      }
      const exists = chapters.some((c) => c.id === state.chapterId);
      if (!exists) {
        return { chapterId: chapters[0].id, charOffset: 0 };
      }
      const position: ReadingPosition = { chapterId: state.chapterId, charOffset: state.charOffset ?? 0 };
      if (state.audioSegmentOrdinal !== null) {
        position.audioSegmentOrdinal = state.audioSegmentOrdinal;
        position.audioOffsetMs = state.audioOffsetMs ?? 0;
      }
      return position;
    },

    savePosition(projectId: string, chapterId: string, charOffset: number): Promise<void> {
      return deps.readingStateRepository.set({
        projectId,
        chapterId,
        charOffset,
        audioSegmentOrdinal: null,
        audioOffsetMs: null,
        readerMode: null,
        fontSize: null,
      });
    },

    /** 阅读偏好持久化（R2）：模式与字号，不动文本/音频位置 */
    saveReaderPrefs(
      projectId: string,
      readerMode: 'scroll' | 'paged',
      fontSize: 'small' | 'standard' | 'large' | 'xlarge',
    ): Promise<void> {
      return deps.readingStateRepository.set({
        projectId,
        chapterId: null,
        charOffset: null,
        audioSegmentOrdinal: null,
        audioOffsetMs: null,
        readerMode,
        fontSize,
      });
    },

    async restoreReaderPrefs(
      projectId: string,
    ): Promise<{ mode: 'scroll' | 'paged'; fontSize: 'small' | 'standard' | 'large' | 'xlarge' }> {
      const state = await deps.readingStateRepository.get(projectId);
      return {
        mode: state?.readerMode === 'paged' ? 'paged' : 'scroll',
        fontSize:
          state?.fontSize === 'small' || state?.fontSize === 'large' || state?.fontSize === 'xlarge'
            ? state.fontSize
            : 'standard',
      };
    },

    /** 章节正文读取：解码文本按章节偏移切片 + 分段（正文高亮/播放映射共用） */
    async getChapterText(projectId: string, chapterId: string): Promise<Result<ChapterTextResult>> {
      const slice = await deps.libraryQuery.readChapterSlice(projectId, chapterId);
      if (!slice) return errError('chapterMissing');
      const { chapter, chapterText: rawText } = slice;
      // B1：净化只影响展示，audio/TTS 仍用原文；偏移通过 offsetMap 往返
      let rulesJson: string | null = null;
      if (deps.settingsRepository) {
        rulesJson = await deps.settingsRepository.get('replacement-rules');
      }
      // B1：净化只影响展示，audio/TTS 仍用原文；偏移通过 offsetMap 往返。
      // issue #200：applyReplacementsWithMap 是章内局部映射（切片从 0 起），
      // 而阅读器/书签/划线/位置全部用全书偏移——必须按章节基址升格后再下发。
      const offsetMap = withChapterBase(
        applyReplacementsWithMap(rawText, rulesJson ? deserializeRules(rulesJson) : []),
        chapter.startOffset,
      );
      const chapterText = offsetMap.text;
      return ok({
        chapter,
        chapterText,
        paragraphs: splitParagraphs(chapterText, chapter.startOffset),
        offsetMap,
      });
    },
  };
}

export type ReadingService = ReturnType<typeof createReadingService>;

import { searchBookWithMeta } from '@/domain/search';
import type { LibraryRepository, SourceFileStore } from '@/domain/ports';
import { errError, errorMessage, ok, type Result } from '@/domain/result';

/**
 * 全文搜索服务（docs/design/2026-11-19-manual-reading-plan.md R3）：
 * 全书纯扫描（domain/search 确定性），结果带章节归属与偏移，可跳转。
 */
export interface SearchDeps {
  libraryRepository: LibraryRepository;
  sourceFileStore: SourceFileStore;
}

export interface BookSearchResult {
  chapterId: string;
  chapterTitle: string;
  charOffset: number;
  excerpt: string;
}

/** 搜索结果页（issue #260）：truncated = 命中超过上限被截断，UI 需提示「还有更多」 */
export interface BookSearchPage {
  hits: BookSearchResult[];
  truncated: boolean;
}

export function createSearchService(deps: SearchDeps) {
  return {
    async searchBook(
      projectId: string,
      query: string,
    ): Promise<Result<BookSearchPage>> {
      try {
        const source = await deps.libraryRepository.getSource(projectId);
        if (!source) return errError('noSource');
        if (query.trim().length === 0) return errError('queryEmpty');
        const text = await deps.sourceFileStore.readDecodedText(source.textSha256);
        const chapters = await deps.libraryRepository.listChapters(projectId);
        const { hits, truncated } = searchBookWithMeta(
          text,
          query.trim(),
          chapters.map((c) => ({
            chapterId: c.id,
            chapterTitle: c.title,
            startOffset: c.startOffset,
            endOffset: c.endOffset,
          })),
        );
        return ok({
          hits: hits.map((hit) => ({
            chapterId: hit.chapterId,
            chapterTitle: hit.chapterTitle,
            charOffset: hit.charOffset,
            excerpt: hit.excerpt,
          })),
          truncated,
        });
      } catch (error) {
        // issue #290：源文本缺失/读取异常收敛为 Result——调用方与页面才能给出失败提示
        return errError('searchFailed', { reason: errorMessage(error) });
      }
    },
  };
}

export type SearchService = ReturnType<typeof createSearchService>;

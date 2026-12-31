/**
 * 全文搜索（docs/design/2026-11-19-manual-reading-plan.md R3）：
 * 纯扫描实现（indexOf 循环），结果带全文偏移与章节归属；
 * 中文精确匹配，拉丁文大小写不敏感（双方小写后比较）。
 */

export interface SearchHit {
  /** 命中起始的全文字符偏移 */
  charOffset: number;
  /** 命中上下文（命中词前后各取 excerptRadius 字符） */
  excerpt: string;
}

/** 搜索结果上限（防大书高频词全量返回打爆 UI） */
export const SEARCH_RESULT_LIMIT = 100;

const EXCERPT_RADIUS = 18;

function normalize(s: string): string {
  return s.toLowerCase();
}

/**
 * 扫描命中偏移 + 是否还有更多（issue #260）：到达上限后再探一次，
 * 区分「正好 100 条」与「被截断」——UI 据此给「还有更多」提示，不再静默截断。
 */
export function collectHitOffsets(text: string, query: string): { offsets: number[]; truncated: boolean } {
  if (query.length === 0) return { offsets: [], truncated: false };
  const haystack = normalize(text);
  const needle = normalize(query);
  if (needle.length === 0) return { offsets: [], truncated: false };
  const offsets: number[] = [];
  let cursor = 0;
  for (;;) {
    const found = haystack.indexOf(needle, cursor);
    if (found === -1) return { offsets, truncated: false };
    offsets.push(found);
    cursor = found + needle.length;
    if (offsets.length >= SEARCH_RESULT_LIMIT) {
      return { offsets, truncated: haystack.indexOf(needle, cursor) !== -1 };
    }
  }
}

/** 在全文中扫描 query 的所有出现位置（确定性） */
export function findHitOffsets(text: string, query: string): number[] {
  return collectHitOffsets(text, query).offsets;
}

export interface SearchHitInput {
  chapterId: string;
  chapterTitle: string;
  /** 章节区间 [start, end)（全文字符偏移） */
  startOffset: number;
  endOffset: number;
}

/** 全文扫描 → 按章节归属折叠的结果（命中偏移所在章节；摘录截断不丢命中词） */
export function searchBook(
  text: string,
  query: string,
  chapters: SearchHitInput[],
): (SearchHit & SearchHitInput)[] {
  return searchBookWithMeta(text, query, chapters).hits;
}

/** 带截断标记的全文扫描（issue #260）：服务层把 truncated 透到 UI 给提示 */
export function searchBookWithMeta(
  text: string,
  query: string,
  chapters: SearchHitInput[],
): { hits: (SearchHit & SearchHitInput)[]; truncated: boolean } {
  const { offsets, truncated } = collectHitOffsets(text, query);
  const hits: (SearchHit & SearchHitInput)[] = [];
  for (const offset of offsets) {
    const chapter =
      chapters.find((c) => offset >= c.startOffset && offset < c.endOffset) ??
      chapters[chapters.length - 1];
    if (!chapter) continue;
    const from = Math.max(0, offset - EXCERPT_RADIUS);
    const to = Math.min(text.length, offset + query.length + EXCERPT_RADIUS);
    hits.push({
      chapterId: chapter.chapterId,
      chapterTitle: chapter.chapterTitle,
      startOffset: chapter.startOffset,
      endOffset: chapter.endOffset,
      charOffset: offset,
      excerpt: (from > 0 ? '…' : '') + text.slice(from, to) + (to < text.length ? '…' : ''),
    });
  }
  return { hits, truncated };
}

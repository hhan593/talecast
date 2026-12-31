/**
 * 划线与笔记（docs/design/2026-11-20-v0.10-v0.16-roadmap.md v0.12.0）。
 * 书级字符偏移半开区间 [start, end)（与书签/阅读位置同一套不变量）；
 * 章节重排后偏移可能失效——不迁移，按偏移尽力回位（与书签同取舍）。
 * 纯函数：区间校验、摘录截取、Markdown 导出渲染。
 */
import type { ErrorKey } from './errors';


export const MAX_ANNOTATION_SPAN_CHARS = 2000;
export const MAX_ANNOTATION_NOTE_CHARS = 2000;
export const EXCERPT_CONTEXT_CHARS = 60;

export interface AnnotationRecord {
  id: string;
  projectId: string;
  chapterId: string;
  startOffset: number;
  endOffset: number;
  /** v1 仅划线；note 为空串即纯划线 */
  kind: 'underline';
  note: string;
  createdAt: number;
  updatedAt: number;
}

/** 划线区间校验：正整数、半开区间、长度上限；返回错误键或 null（文案由服务层经 ERRORS 表解析） */
export function assertAnnotationSpan(startOffset: number, endOffset: number, chapterEndOffset: number): ErrorKey | null {
  if (!Number.isInteger(startOffset) || !Number.isInteger(endOffset)) return 'annotationSpanInteger';
  if (startOffset < 0 || endOffset <= startOffset) return 'annotationSpanInvalid';
  if (endOffset - startOffset > MAX_ANNOTATION_SPAN_CHARS) {
    return 'annotationSpanTooLong';
  }
  if (endOffset > chapterEndOffset) return 'annotationSpanOutOfRange';
  return null;
}

/** 笔记长度校验 */
export function assertAnnotationNote(note: string): ErrorKey | null {
  if (note.length > MAX_ANNOTATION_NOTE_CHARS) {
    return 'annotationNoteTooLong';
  }
  return null;
}

/** 摘录渲染：划线原文 + 前后各 60 字上下文（原文全文级切片） */
export function buildAnnotationExcerpt(
  fullText: string,
  startOffset: number,
  endOffset: number,
): { excerpt: string; contextBefore: string; contextAfter: string } {
  const excerpt = fullText.slice(startOffset, endOffset).replace(/\s+/g, ' ').trim();
  const contextBefore = fullText
    .slice(Math.max(0, startOffset - EXCERPT_CONTEXT_CHARS), startOffset)
    .replace(/\s+/g, ' ')
    .trim();
  const contextAfter = fullText
    .slice(endOffset, Math.min(fullText.length, endOffset + EXCERPT_CONTEXT_CHARS))
    .replace(/\s+/g, ' ')
    .trim();
  return { excerpt, contextBefore, contextAfter };
}

export interface AnnotationMarkdownItem {
  chapterTitle: string;
  excerpt: string;
  note: string;
  createdAt: number;
}

/** Markdown 导出渲染（确定性：同输入同输出） */
export function renderAnnotationsMarkdown(bookTitle: string, items: AnnotationMarkdownItem[]): string {
  const lines: string[] = [`# 《${bookTitle}》 划线与笔记`, ''];
  if (items.length === 0) {
    lines.push('（暂无划线与笔记）');
    return lines.join('\n');
  }
  let lastChapter: string | null = null;
  for (const item of items) {
    if (item.chapterTitle !== lastChapter) {
      lines.push(`## ${item.chapterTitle}`, '');
      lastChapter = item.chapterTitle;
    }
    lines.push(`> ${item.excerpt}`, '');
    if (item.note.length > 0) {
      lines.push(`**笔记**：${item.note}`, '');
    }
    const date = new Date(item.createdAt);
    const dateStr = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    lines.push(`<sub>${dateStr}</sub>`, '', '---', '');
  }
  return lines.join('\n');
}

/**
 * 高亮渲染辅助：把文本按区间集合切片（普通/高亮交替）。
 * 区间为文本内相对偏移半开区间，重叠合并；确定性输出。
 */
export interface StyledSlice {
  text: string;
  highlighted: boolean;
}

/** 选区叠加渲染切片（issue #246）：selected 优先级高于 highlighted */
export interface StyledSelectionSlice extends StyledSlice {
  selected: boolean;
}

export function sliceStyledText(text: string, ranges: { start: number; end: number }[]): StyledSlice[] {
  return sliceStyledTextWithSelection(text, ranges, null).map(({ text: sliceText, highlighted }) => ({
    text: sliceText,
    highlighted,
  }));
}

/**
 * 选区叠加切片（issue #246）：把普通/划线高亮区间与长按选区一起切开，
 * 重叠处选区优先（selected=true 时不再标 highlighted），相邻同类片段合并。
 * 入参区间均为文本内相对偏移半开区间，越界自动裁剪。
 */
export function sliceStyledTextWithSelection(
  text: string,
  ranges: { start: number; end: number }[],
  selection: { start: number; end: number } | null,
): StyledSelectionSlice[] {
  const clampRange = (range: { start: number; end: number }) => ({
    start: Math.max(0, range.start),
    end: Math.min(text.length, range.end),
  });
  const merged: { start: number; end: number }[] = [];
  for (const raw of [...ranges].sort((a, b) => a.start - b.start)) {
    const { start, end } = clampRange(raw);
    if (end <= start) continue;
    const last = merged[merged.length - 1];
    if (last && start <= last.end) last.end = Math.max(last.end, end);
    else merged.push({ start, end });
  }
  const sel = selection ? clampRange(selection) : null;
  const selectionRange = sel && sel.end > sel.start ? sel : null;

  const boundaries = new Set<number>([0, text.length]);
  for (const range of merged) {
    boundaries.add(range.start);
    boundaries.add(range.end);
  }
  if (selectionRange) {
    boundaries.add(selectionRange.start);
    boundaries.add(selectionRange.end);
  }
  const points = [...boundaries].filter((point) => point >= 0 && point <= text.length).sort((a, b) => a - b);

  const slices: StyledSelectionSlice[] = [];
  for (let i = 0; i < points.length - 1; i += 1) {
    const start = points[i];
    const end = points[i + 1];
    if (end <= start) continue;
    const medium = merged.some((range) => range.start <= start && range.end >= end);
    const selected = selectionRange !== null && selectionRange.start <= start && selectionRange.end >= end;
    const highlighted = !selected && medium;
    const sliceText = text.slice(start, end);
    const last = slices[slices.length - 1];
    if (last && last.selected === selected && last.highlighted === highlighted) {
      last.text += sliceText;
    } else {
      slices.push({ text: sliceText, highlighted, selected });
    }
  }
  return slices.length > 0 ? slices : [{ text, highlighted: false, selected: false }];
}

/**
 * 选区是否已不属于当前章（issue #210）：选区是全书偏移，sectionRange 由阅读器按当前章
 * 生成。切章后旧选区仍指向旧章区间——此时应立即清掉（否则操作条残留、划线写到旧章偏移）。
 * 空选区永远视为失效。
 */
export function selectionStaleForChapter(
  selection: { start: number; end: number } | null,
  chapter: { startOffset: number; endOffset: number } | null,
): boolean {
  if (!selection) return false;
  if (!chapter) return true;
  return selection.start < chapter.startOffset || selection.end > chapter.endOffset;
}

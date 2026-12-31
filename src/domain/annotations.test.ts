import { describe, expect, it } from 'vitest';

import {
  assertAnnotationNote,
  assertAnnotationSpan,
  buildAnnotationExcerpt,
  renderAnnotationsMarkdown,
  selectionStaleForChapter,
  sliceStyledText,
  sliceStyledTextWithSelection,
} from './annotations';

describe('v0.12.0 划线与笔记（domain）', () => {
  it('区间校验：非法/超长/越界拒绝', () => {
    expect(assertAnnotationSpan(10, 5, 100)).toBe('annotationSpanInvalid');
    expect(assertAnnotationSpan(-1, 10, 100)).toBe('annotationSpanInvalid');
    expect(assertAnnotationSpan(10, 10 + 2001, 9999)).toBe('annotationSpanTooLong');
    expect(assertAnnotationSpan(10, 500, 400)).toBe('annotationSpanOutOfRange');
    expect(assertAnnotationSpan(10, 20, 100)).toBeNull();
  });

  it('笔记长度校验', () => {
    expect(assertAnnotationNote('好句')).toBeNull();
    expect(assertAnnotationNote('长'.repeat(2001))).toBe('annotationNoteTooLong');
  });

  it('摘录：划线原文 + 前后上下文（空白折叠）', () => {
    const text = '前文铺垫。\n林晚冷声道："滚出去。"\n后文收束。';
    const start = text.indexOf('林晚');
    const end = text.indexOf('滚出去') + 3;
    const result = buildAnnotationExcerpt(text, start, end);
    expect(result.excerpt).toBe('林晚冷声道："滚出去');
    expect(result.contextBefore).toBe('前文铺垫。');
    expect(result.contextAfter).toBe('。" 后文收束。');
  });

  it('Markdown 渲染：按章节分组、笔记可空、确定性', () => {
    const items = [
      { chapterTitle: '第一章', excerpt: '摘录一', note: '写得好', createdAt: 1 },
      { chapterTitle: '第一章', excerpt: '摘录二', note: '', createdAt: 2 },
      { chapterTitle: '第二章', excerpt: '摘录三', note: '记一笔', createdAt: 3 },
    ];
    const a = renderAnnotationsMarkdown('书名', items);
    const b = renderAnnotationsMarkdown('书名', items);
    expect(a).toBe(b);
    expect(a).toContain('## 第一章');
    expect(a).toContain('> 摘录一');
    expect(a).toContain('**笔记**：写得好');
    expect(a).toContain('## 第二章');
    expect(renderAnnotationsMarkdown('空书', [])).toContain('暂无');
  });

  it('sliceStyledText：重叠合并、越界裁剪、顺序切片', () => {
    const text = '一二三四五六七';
    expect(sliceStyledText(text, [])).toEqual([{ text, highlighted: false }]);
    expect(sliceStyledText(text, [{ start: 2, end: 5 }])).toEqual([
      { text: '一二', highlighted: false },
      { text: '三四五', highlighted: true },
      { text: '六七', highlighted: false },
    ]);
    // 重叠合并
    expect(sliceStyledText(text, [
      { start: 1, end: 3 },
      { start: 2, end: 6 },
    ])).toEqual([
      { text: '一', highlighted: false },
      { text: '二三四五六', highlighted: true },
      { text: '七', highlighted: false },
    ]);
    // 越界裁剪
    expect(sliceStyledText(text, [{ start: -5, end: 100 }])).toEqual([
      { text, highlighted: true },
    ]);
  });
});

describe('sliceStyledTextWithSelection（issue #246）', () => {
  const text = '一二三四五六七';

  it('无选区时与 sliceStyledText 结果一致', () => {
    const ranges = [{ start: 1, end: 3 }, { start: 4, end: 6 }];
    expect(sliceStyledTextWithSelection(text, ranges, null)).toEqual([
      { text: '一', highlighted: false, selected: false },
      { text: '二三', highlighted: true, selected: false },
      { text: '四', highlighted: false, selected: false },
      { text: '五六', highlighted: true, selected: false },
      { text: '七', highlighted: false, selected: false },
    ]);
  });

  it('选区独立出现时切出 selected 片段', () => {
    expect(sliceStyledTextWithSelection(text, [], { start: 2, end: 5 })).toEqual([
      { text: '一二', highlighted: false, selected: false },
      { text: '三四五', highlighted: false, selected: true },
      { text: '六七', highlighted: false, selected: false },
    ]);
  });

  it('选区与高亮重叠时选区优先：重叠段不再标 highlighted', () => {
    expect(sliceStyledTextWithSelection(text, [{ start: 1, end: 5 }], { start: 3, end: 7 })).toEqual([
      { text: '一', highlighted: false, selected: false },
      { text: '二三', highlighted: true, selected: false },
      { text: '四五六七', highlighted: false, selected: true },
    ]);
  });

  it('选区完全落在高亮内部：高亮被切成两段', () => {
    expect(sliceStyledTextWithSelection(text, [{ start: 1, end: 6 }], { start: 3, end: 4 })).toEqual([
      { text: '一', highlighted: false, selected: false },
      { text: '二三', highlighted: true, selected: false },
      { text: '四', highlighted: false, selected: true },
      { text: '五六', highlighted: true, selected: false },
      { text: '七', highlighted: false, selected: false },
    ]);
  });

  it('越界裁剪、空选区或零长选区视为无选区', () => {
    expect(sliceStyledTextWithSelection(text, [], { start: -5, end: 100 })).toEqual([
      { text, highlighted: false, selected: true },
    ]);
    expect(sliceStyledTextWithSelection(text, [], { start: 3, end: 3 })).toEqual([
      { text, highlighted: false, selected: false },
    ]);
    // 选区完全在文本之外：不产生选中片段
    expect(sliceStyledTextWithSelection(text, [], { start: 20, end: 30 })).toEqual([
      { text, highlighted: false, selected: false },
    ]);
  });
});

describe('selectionStaleForChapter（issue #210）', () => {
  const chapter = { startOffset: 1000, endOffset: 2000 };

  it('无选区永不失效', () => {
    expect(selectionStaleForChapter(null, chapter)).toBe(false);
    expect(selectionStaleForChapter(null, null)).toBe(false);
  });

  it('选区完全落在当前章内：有效', () => {
    expect(selectionStaleForChapter({ start: 1100, end: 1200 }, chapter)).toBe(false);
    expect(selectionStaleForChapter({ start: 1000, end: 2000 }, chapter)).toBe(false);
  });

  it('选区起点早于章首（切到后续章后的旧章选区）：失效', () => {
    expect(selectionStaleForChapter({ start: 900, end: 950 }, chapter)).toBe(true);
  });

  it('选区终点超出章尾（跳回前章后的旧章选区）：失效', () => {
    expect(selectionStaleForChapter({ start: 1900, end: 2100 }, chapter)).toBe(true);
  });

  it('没有当前章：一切选区都失效', () => {
    expect(selectionStaleForChapter({ start: 10, end: 20 }, null)).toBe(true);
  });
});

import { describe, expect, it } from 'vitest';

import { collectHitOffsets, findHitOffsets, SEARCH_RESULT_LIMIT, searchBook, searchBookWithMeta } from './search';

describe('findHitOffsets', () => {
  it('全部命中位置，支持重叠推进', () => {
    expect(findHitOffsets('啊啊啊', '啊')).toEqual([0, 1, 2]);
    expect(findHitOffsets('Hello hello HELLO', 'hello')).toEqual([0, 6, 12]);
    expect(findHitOffsets('没有命中', '存在')).toEqual([]);
    expect(findHitOffsets('任意', '')).toEqual([]);
  });
});

describe('searchBook', () => {
  const chapters = [
    { chapterId: 'c1', chapterTitle: '第一章', startOffset: 0, endOffset: 20 },
    { chapterId: 'c2', chapterTitle: '第二章', startOffset: 20, endOffset: 40 },
  ];
  const text = 'A'.repeat(20) + 'B'.repeat(20);

  it('命中归属正确章节，摘录含命中词', () => {
    const results = searchBook(text, 'B', chapters);
    expect(results.length).toBe(20);
    expect(results[0].chapterId).toBe('c2');
    expect(results[0].excerpt).toContain('B');
  });

  it('边界命中归入前一章（半开区间）', () => {
    const results = searchBook(text, 'A', chapters);
    expect(results.every((r) => r.chapterId === 'c1')).toBe(true);
  });
});

describe('截断标记（issue #260）', () => {
  const chapters = [{ chapterId: 'c1', chapterTitle: '全章', startOffset: 0, endOffset: 1000 }];

  it('命中数不足上限：truncated = false', () => {
    const text = '啊'.repeat(10);
    expect(collectHitOffsets(text, '啊')).toEqual({ offsets: Array.from({ length: 10 }, (_, i) => i), truncated: false });
  });

  it('正好等于上限：仍有更多为 false，再多一个才为 true', () => {
    const exact = '啊'.repeat(SEARCH_RESULT_LIMIT);
    expect(collectHitOffsets(exact, '啊').truncated).toBe(false);
    const over = '啊'.repeat(SEARCH_RESULT_LIMIT + 1);
    const result = collectHitOffsets(over, '啊');
    expect(result.offsets.length).toBe(SEARCH_RESULT_LIMIT);
    expect(result.truncated).toBe(true);
  });

  it('searchBookWithMeta 透出 truncated，searchBook 保持旧返回形状', () => {
    const text = '啊'.repeat(SEARCH_RESULT_LIMIT + 5);
    const meta = searchBookWithMeta(text, '啊', chapters);
    expect(meta.hits.length).toBe(SEARCH_RESULT_LIMIT);
    expect(meta.truncated).toBe(true);
    expect(searchBook(text, '啊', chapters).length).toBe(SEARCH_RESULT_LIMIT);
  });
});

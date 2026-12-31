import { describe, expect, it } from 'vitest';

import {
  assertAdoptable,
  assertUndoable,
  buildInitialChapterDrafts,
  detectChapterHeadingsInText,
  parseChapterDrafts,
  splitPreviewSlice } from './split';

describe('detectChapterHeadingsInText', () => {
  it('命中标题并给出行号与字符偏移', () => {
    const text = '序言\n第一章 重逢\n正文第一段\n\n第 12 章 山雨欲来\n正文第二段';
    const result = detectChapterHeadingsInText(text);
    expect(result).toEqual([
      { lineIndex: 1, startOffset: text.indexOf('第一章'), title: '第一章 重逢' },
      { lineIndex: 4, startOffset: text.indexOf('第 12 章'), title: '第 12 章 山雨欲来' },
    ]);
  });

  it('不命中正文里的伪标题', () => {
    const text = '他想起第一章节考试的事\n第一章还没写到\n这是第二章的内容\n';
    expect(detectChapterHeadingsInText(text)).toEqual([]);
  });

  it('网文常见变体：冒号式标题、大写数字、万位序号、卷行（用户实报几千章只识 4 章的根因）', () => {
    const text = [
      '第一章：重逢',
      '第2章：别离',
      '第壹佰零三章 归来',
      '第一万零二章 千里之行',
      '第一卷',
    ].join('\n');
    expect(detectChapterHeadingsInText(text).map((h) => h.title)).toEqual([
      '第一章：重逢',
      '第2章：别离',
      '第壹佰零三章 归来',
      '第一万零二章 千里之行',
      '第一卷',
    ]);
  });

  it('括号装饰：整行包裹与只包标题两种形态，装饰不进标题', () => {
    const text = '【第一章】开局\n「第二章 转折」\n〖第三章 修炼〗\n';
    expect(detectChapterHeadingsInText(text).map((h) => h.title)).toEqual([
      '第一章 开局',
      '第二章 转折',
      '第三章 修炼',
    ]);
  });
});

describe('splitPreviewSlice（拆点前后文预览，issue #135）', () => {
  const text = '清晨的雾还没有散去，青石板路上已经响起了脚步声。沈青梧撑着油纸伞走过石桥。';

  it('取切点前后各 radius 字', () => {
    const offset = text.indexOf('沈青梧');
    const { before, after } = splitPreviewSlice(text, offset, 10);
    expect(before.endsWith('脚步声。')).toBe(true);
    expect(after.startsWith('沈青梧')).toBe(true);
    expect(after.length).toBeLessThanOrEqual(10);
  });

  it('越界钳制：负偏移取 0、超长取文本尾', () => {
    expect(splitPreviewSlice(text, -5, 6).before).toBe('');
    expect(splitPreviewSlice(text, 0, 6).after.startsWith('清晨的雾')).toBe(true);
    const tail = splitPreviewSlice(text, text.length + 100, 8);
    expect(tail.before.endsWith('走过石桥。')).toBe(true);
    expect(tail.after).toBe('');
  });
});

describe('buildChapterDrafts / buildInitialChapterDrafts', () => {
  it('章节半开区间衔接、覆盖全文，含前言与末章收尾', () => {
    const text = '前言文字\n第一章 重逢\n甲的正文\n第二章 别离\n乙的正文收尾';
    const drafts = buildInitialChapterDrafts(text);
    expect(drafts.map((d) => d.title)).toEqual(['前言', '第一章 重逢', '第二章 别离']);
    expect(drafts[0]).toMatchObject({ startOffset: 0, endOffset: text.indexOf('第一章') });
    expect(drafts[1]).toMatchObject({ startOffset: text.indexOf('第一章'), endOffset: text.indexOf('第二章') });
    expect(drafts[2]).toMatchObject({ startOffset: text.indexOf('第二章'), endOffset: text.length });
    // 衔接与覆盖
    for (let i = 1; i < drafts.length; i++) {
      expect(drafts[i].startOffset).toBe(drafts[i - 1].endOffset);
    }
    // 按偏移取回的章文正确
    expect(text.slice(drafts[1].startOffset, drafts[1].endOffset)).toBe('第一章 重逢\n甲的正文\n');
  });

  it('无标题命中时整本为单章', () => {
    const text = '没有章节标题的一本书';
    const drafts = buildInitialChapterDrafts(text);
    expect(drafts).toEqual([
      { title: '全文', startOffset: 0, endOffset: text.length, headingLine: null },
    ]);
  });

  it('首个标题前为纯空白时不产生前言章', () => {
    const text = '\n\n第一章 起点\n内容';
    const drafts = buildInitialChapterDrafts(text);
    expect(drafts.map((d) => d.title)).toEqual(['第一章 起点']);
    expect(drafts[0].startOffset).toBe(text.indexOf('第一章'));
  });
});

describe('采用/撤销守卫', () => {
  const base = { currentRevision: 3, expectedRevision: 3 };
  it('pending 且修订匹配才可采用', () => {
    expect(assertAdoptable('pending', base.currentRevision, base.expectedRevision)).toBeNull();
    expect(assertAdoptable('adopted', base.currentRevision, base.expectedRevision)).toBe('proposalNotPending');
    expect(assertAdoptable('pending', 4, 3)).toBe('revisionConflict');
  });
  it('只有 adopted 才可撤销', () => {
    expect(assertUndoable('adopted', base.currentRevision, base.expectedRevision)).toBeNull();
    expect(assertUndoable('pending', base.currentRevision, base.expectedRevision)).toBe('proposalNotAdopted');
    expect(assertUndoable('withdrawn', base.currentRevision, base.expectedRevision)).toBe('proposalNotAdopted');
  });
});

describe('parseChapterDrafts（落库负载安全解析，issue #256）', () => {
  it('合法负载原样还原四字段', () => {
    const drafts = [
      { title: '第一章 重逢', startOffset: 0, endOffset: 100, headingLine: 0 },
      { title: '第二章 别离', startOffset: 100, endOffset: 200, headingLine: null },
    ];
    expect(parseChapterDrafts(JSON.stringify(drafts))).toEqual(drafts);
  });

  it('坏 JSON / 非数组返回 null，不抛异常', () => {
    expect(parseChapterDrafts('')).toBeNull();
    expect(parseChapterDrafts('{oops')).toBeNull();
    expect(parseChapterDrafts('{"title":"x"}')).toBeNull();
    expect(parseChapterDrafts('null')).toBeNull();
  });

  it('助手候选缺 headingLine：缺省归 null（助手 payload 只写三字段）', () => {
    const parsed = parseChapterDrafts(JSON.stringify([{ title: '上', startOffset: 0, endOffset: 10 }]));
    expect(parsed).toEqual([{ title: '上', startOffset: 0, endOffset: 10, headingLine: null }]);
  });

  it('字段类型不对的条目整体判坏', () => {
    expect(parseChapterDrafts('[null]')).toBeNull();
    expect(parseChapterDrafts(JSON.stringify([{ title: 1, startOffset: 0, endOffset: 1, headingLine: null }]))).toBeNull();
    expect(parseChapterDrafts(JSON.stringify([{ title: 'a', startOffset: '0', endOffset: 1, headingLine: null }]))).toBeNull();
    expect(parseChapterDrafts(JSON.stringify([{ title: 'a', startOffset: 0, endOffset: 1, headingLine: '0' }]))).toBeNull();
  });
});

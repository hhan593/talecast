import { describe, expect, it } from 'vitest';

import { nextTheme, isReaderThemeKey, READER_THEMES, THEME_CYCLE } from './reader-theme';
import { pageChunkSlice, paginateText, paragraphIndexAtScrollY, paragraphIndexForOffset, resolveReaderTarget } from './reader';

describe('reader theme', () => {
  it('主题循环：四套主题顺序循环', () => {
    expect(nextTheme('paper')).toBe('green');
    expect(nextTheme('green')).toBe('white');
    expect(nextTheme('white')).toBe('night');
    expect(nextTheme('night')).toBe('paper');
  });

  it('四套主题 token 完整（bg/surface/text/muted/border/action/actionText/highlightBg/accent）', () => {
    for (const [key, tokens] of Object.entries(READER_THEMES)) {
      for (const prop of ['bg', 'bgHex', 'surface', 'text', 'muted', 'mutedHex', 'border', 'action', 'actionText', 'highlightBg', 'accent']) {
        expect(tokens[prop as keyof typeof tokens]).toBeDefined();
      }
      void key;
    }
  });

  it('isReaderThemeKey 校验', () => {
    expect(isReaderThemeKey('paper')).toBe(true);
    expect(isReaderThemeKey('dark')).toBe(false);
  });

  it('THEME_CYCLE 与 nextTheme 一致', () => {
    for (const key of THEME_CYCLE) {
      const index = THEME_CYCLE.indexOf(key);
      expect(nextTheme(key)).toBe(THEME_CYCLE[(index + 1) % THEME_CYCLE.length]);
    }
  });
});

describe('v0.8.0 排版分页（段间距 / 首行缩进）', () => {
  /** 6 段，每段 23 字（3 视觉行 @10 字/行），单换行分隔 */
  const text = Array.from({ length: 6 }, (_, i) => `第${i}段${'字'.repeat(20)}`).join('\n');

  function assertConcatenation(pages: ReturnType<typeof paginateText>, source: string, base: number) {
    const joined = pages
      .map((p) => source.slice(p.startOffset - base, p.endOffset - base))
      .join('');
    expect(joined).toBe(source);
  }

  it('段间距像素预算：同页段边界预留间距，页切片拼接仍为全文', () => {
    const metrics = { charsPerLine: 10, linesPerPage: 4, lineHeightPx: 20, paragraphSpacingPx: 10 };
    const pages = paginateText(text, 100, metrics);
    assertConcatenation(pages, text, 100);
    // 页容量 80px：3 行段（60px）+ 间距 10 + 下一行 20 = 90 超限 → 每页只装 1 段
    expect(pages.length).toBe(6);
    // 无间距时同容量更省行：每页 4 视觉行（1 段 + 下段首行）
    const plain = paginateText(text, 100, { charsPerLine: 10, linesPerPage: 4 });
    expect(plain.length).toBe(5);
  });

  it('跨页边界不重复计间距：页尾恰为段尾时间距落在两页之外', () => {
    const metrics = { charsPerLine: 10, linesPerPage: 3, lineHeightPx: 20, paragraphSpacingPx: 30 };
    const pages = paginateText(text, 0, metrics);
    // 每段 3 视觉行 = 每页恰好一段（60px = 容量）；间距 30 若计入将切为 2 行/页
    expect(pages.length).toBe(6);
    assertConcatenation(pages, text, 0);
  });

  it('首行缩进：段首行少排 N 字，页数随之增加且不丢字', () => {
    const line = '一二三四五六七八九十'; // 10 字
    const source = `${line}\n${line}`;
    const base = 0;
    const without = paginateText(source, base, { charsPerLine: 10, linesPerPage: 2 });
    const withIndent = paginateText(source, base, {
      charsPerLine: 10,
      linesPerPage: 2,
      indentChars: 2,
    });
    // 无缩进：每行 1 视觉段 → 两行同页；缩进后每行 2 段 → 每页一段
    expect(without.length).toBe(1);
    expect(withIndent.length).toBe(2);
    assertConcatenation(withIndent, source, base);
    assertConcatenation(without, source, base);
  });

  it('像素预算下空行仍计一行高度（行为与旧分页一致）', () => {
    const source = '甲乙丙丁\n\n戊己庚辛';
    const metrics = { charsPerLine: 4, linesPerPage: 2, lineHeightPx: 20, paragraphSpacingPx: 10 };
    const pages = paginateText(source, 0, metrics);
    assertConcatenation(pages, source, 0);
    // 3 行（含空行）：页容量 40px；行1(20) 空行(20+间距10 超) → 每页 1 行
    expect(pages.length).toBe(3);
  });
});

describe('v0.19.x 滚动模式位置互查（issue #64 收尾）', () => {
  it('paragraphIndexAtScrollY：顶边所在段 = 最后一个 top ≤ scrollY 的段', () => {
    const tops = [0, 120, 300, 300, 480];
    expect(paragraphIndexAtScrollY([], 0)).toBe(0); // 空章节回落首段
    expect(paragraphIndexAtScrollY(tops, 0)).toBe(0);
    expect(paragraphIndexAtScrollY(tops, 119.9)).toBe(0);
    expect(paragraphIndexAtScrollY(tops, 120)).toBe(1);
    expect(paragraphIndexAtScrollY(tops, 250)).toBe(1); // 段中间仍在该段
    expect(paragraphIndexAtScrollY(tops, 300)).toBe(3); // 零高段与上段同顶：取后者
    expect(paragraphIndexAtScrollY(tops, 479)).toBe(3);
    expect(paragraphIndexAtScrollY(tops, 480)).toBe(4);
    expect(paragraphIndexAtScrollY(tops, 9999)).toBe(4); // 越界回落末段
  });

  it('paragraphIndexForOffset：恢复定位 = 最后一个 startOffset ≤ offset 的段', () => {
    const starts = [100, 160, 220];
    expect(paragraphIndexForOffset([0], 9999)).toBe(0);
    expect(paragraphIndexForOffset(starts, 0)).toBe(0); // 越界回落首段
    expect(paragraphIndexForOffset(starts, 100)).toBe(0);
    expect(paragraphIndexForOffset(starts, 159)).toBe(0);
    expect(paragraphIndexForOffset(starts, 161)).toBe(1);
    expect(paragraphIndexForOffset(starts, 250)).toBe(2); // 段中间仍在末段
  });
});

describe('resolveReaderTarget（issue #206）', () => {
  const base = {
    chapterBaseOffset: 1000,
    chaptersPreviousBase: 1000,
    currentOffset: 1400,
    initialOffset: 1200,
    jumpToken: 1,
    previousJumpToken: 1,
  };

  it('同章无新跳转：沿用当前阅读位置，不跳', () => {
    expect(resolveReaderTarget(base)).toEqual({ offset: 1400, jump: false });
  });

  it('同章且带来新的显式跳转：跳到 initialOffset', () => {
    expect(resolveReaderTarget({ ...base, jumpToken: 2 })).toEqual({ offset: 1200, jump: true });
  });

  it('跨章：优先跳转目标，未带恢复点则落到章节起点', () => {
    expect(
      resolveReaderTarget({ ...base, chapterBaseOffset: 2000, chaptersPreviousBase: 1000, initialOffset: 2050 }),
    ).toEqual({ offset: 2050, jump: true });
    expect(
      resolveReaderTarget({ ...base, chapterBaseOffset: 2000, chaptersPreviousBase: 1000, initialOffset: 0 }),
    ).toEqual({ offset: 2000, jump: true });
  });

  it('首次挂载（previousBase 为 null）视同跨章：用恢复点或章节起点', () => {
    expect(
      resolveReaderTarget({ ...base, chaptersPreviousBase: null, initialOffset: 1200 }),
    ).toEqual({ offset: 1200, jump: true });
    expect(
      resolveReaderTarget({ ...base, chaptersPreviousBase: null, initialOffset: 0 }),
    ).toEqual({ offset: 1000, jump: true });
  });

  it('同章但 initialOffset 恰等于章节起点（0 偏移书签）：视为显式跳回章节起点', () => {
    expect(resolveReaderTarget({ ...base, jumpToken: 3, initialOffset: 1000 })).toEqual({
      offset: 1000,
      jump: true,
    });
  });
});

describe('pageChunkSlice（issue #228）', () => {
  const base = 5000;

  it('首页：页/段同为全书偏移，减基址后与章内切片一致', () => {
    const page = { startOffset: base, endOffset: base + 12 };
    const para = { startOffset: base, endOffset: base + 10 };
    expect(pageChunkSlice(base, page, para)).toEqual({ from: 0, to: 10 });
  });

  it('第 2 页起：减的是章节基址而不是页起始偏移，正文不重复章首', () => {
    const chapterText = 'AAAAAAAAAA\nBBBBBBBBBB\nCCCCCCCCCC';
    // 每段 10 字 + 换行，页 = 每段一页
    const para = { startOffset: base + 11, endOffset: base + 21 };
    const page = { startOffset: base + 11, endOffset: base + 22 };
    const slice = pageChunkSlice(base, page, para);
    expect(slice).toEqual({ from: 11, to: 21 });
    expect(chapterText.slice(slice!.from, slice!.to)).toBe('BBBBBBBBBB');
  });

  it('跨页段：只取页内交集，区间为章内局部偏移', () => {
    const para = { startOffset: base + 10, endOffset: base + 30 };
    const page = { startOffset: base + 18, endOffset: base + 40 };
    expect(pageChunkSlice(base, page, para)).toEqual({ from: 18, to: 30 });
  });

  it('页与段无交集返回 null，且不因基址为负/页非零错位', () => {
    const page = { startOffset: base + 100, endOffset: base + 150 };
    const para = { startOffset: base, endOffset: base + 50 };
    expect(pageChunkSlice(base, page, para)).toBeNull();
  });

  it('分页结果每页切片均落在章内文本范围，且第 2 页起不重复首页正文', () => {
    const text = Array.from({ length: 6 }, (_, i) => `第${i}段${'字'.repeat(20)}`).join('\n');
    const metrics = { charsPerLine: 10, linesPerPage: 3 };
    const pages = paginateText(text, base, metrics);
    // 每段 23 字 = 3 视觉行，每页 3 行 → 每页恰好一段
    expect(pages.length).toBe(6);
    const paragraphs = text.split('\n').map((line, i) => {
      const cursor = text.indexOf(line, 0);
      return { text: line, startOffset: base + cursor, endOffset: base + cursor + line.length };
    });
    const pageTexts = pages.map((page) =>
      paragraphs
        .map((para) => {
          const slice = pageChunkSlice(base, page, para);
          return slice ? text.slice(slice.from, slice.to) : '';
        })
        .join(''),
    );
    expect(pageTexts[0]).toBe(paragraphs[0].text);
    expect(pageTexts[1]).toBe(paragraphs[1].text);
    expect(new Set(pageTexts).size).toBe(6);
    for (const [i, page] of pages.entries()) {
      for (const para of paragraphs) {
        const slice = pageChunkSlice(base, page, para);
        if (slice) {
          expect(slice.from).toBeGreaterThanOrEqual(0);
          expect(slice.to).toBeLessThanOrEqual(text.length);
        }
      }
      void i;
    }
  });
});

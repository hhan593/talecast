import { describe, expect, it } from 'vitest';

import {
  applyReplacements,
  applyReplacementsWithMap,
  deserializeRules,
  serializeRules,
  withChapterBase,
} from './replacement';

describe('applyReplacements', () => {
  it('正则净化页眉广告行', () => {
    const rules = [{ find: '^\\s*[（(]?本章由[\\S\\s]*?[）)]?\\s*$', replace: '', isRegex: true }];
    expect(applyReplacements('正文第一行\n（本章由起点中文网首发）\n正文第二行', rules)).toBe(
      '正文第一行\n\n正文第二行',
    );
  });

  it('字面量替换', () => {
    const rules = [{ find: '广告', replace: '' }];
    expect(applyReplacements('没有广告的内容', rules)).toBe('没有的内容');
  });

  it('无效正则跳过不抛错', () => {
    const rules = [{ find: '[invalid', replace: '', isRegex: true }];
    expect(applyReplacements('原文', rules)).toBe('原文');
  });

  it('空规则列表返回原文', () => {
    expect(applyReplacements('原文', [])).toBe('原文');
  });
});

describe('applyReplacementsWithMap（B1）', () => {
  it('删除区间后展示偏移可回到原文，删除区折到前一个展示位置', () => {
    const mapped = applyReplacementsWithMap('甲广告乙', [{ find: '广告', replace: '' }]);
    expect(mapped.text).toBe('甲乙');
    expect(mapped.toSource(0)).toBe(0);
    expect(mapped.toSource(1)).toBe(3);
    expect(mapped.toDisplay(0)).toBe(0);
    expect(mapped.toDisplay(2)).toBe(1);
    expect(mapped.toDisplay(3)).toBe(1);
    expect(mapped.toDisplay(4)).toBe(2);
  });

  it('正则替换的捕获组与映射同时生效', () => {
    const mapped = applyReplacementsWithMap('A-1 B-2', [
      { find: '([A-Z])-(\\d)', replace: '$2$1', isRegex: true },
    ]);
    expect(mapped.text).toBe('1A 2B');
    expect(mapped.toSource(0)).toBe(0);
    expect(mapped.toSource(1)).toBe(0);
    expect(mapped.toSource(2)).toBe(3);
  });
});

describe('withChapterBase（issue #200）', () => {
  it('无规则时按章节基址恒等换算（第 2 章起不再被钳到章内长度）', () => {
    const inner = applyReplacementsWithMap('乙'.repeat(1200), []);
    const map = withChapterBase(inner, 2000);
    expect(map.toSource(2600)).toBe(2600);
    expect(map.toDisplay(2600)).toBe(2600);
    expect(map.toSource(2000)).toBe(2000);
    expect(map.toDisplay(2000)).toBe(2000);
  });

  it('净化删除区间时仍按全书偏移往返', () => {
    const inner = applyReplacementsWithMap('甲广告乙丙丁', [{ find: '广告', replace: '' }]);
    const map = withChapterBase(inner, 100);
    expect(inner.text).toBe('甲乙丙丁');
    // 全书偏移 101（展示第 1 字）→ 源 104（"甲" 在章内偏移 0 + "广告" 3 字 → 实际是 103）
    expect(map.toSource(101)).toBe(103);
    // 源 103（"乙"）→ 展示 101
    expect(map.toDisplay(103)).toBe(101);
    // 删除区源 101/102 折到其后第一个展示位置 101
    expect(map.toDisplay(101)).toBe(101);
    expect(map.toDisplay(102)).toBe(101);
  });

  it('越界偏移钳到章节区间两端', () => {
    const inner = applyReplacementsWithMap('乙'.repeat(100), []);
    const map = withChapterBase(inner, 3000);
    expect(map.toSource(0)).toBe(3000);
    // 末位是章节闭区间末端（与 chapter.endOffset 同口径）
    expect(map.toSource(99999)).toBe(3100);
    expect(map.toDisplay(0)).toBe(3000);
    expect(map.toDisplay(99999)).toBe(3100);
  });
});

describe('serializeRules / deserializeRules', () => {
  it('序列化往返一致', () => {
    const rules = [{ find: 'A', replace: 'B', isRegex: false }];
    expect(deserializeRules(serializeRules(rules))).toEqual(rules);
  });

  it('坏 JSON 返回空数组', () => {
    expect(deserializeRules('not-json')).toEqual([]);
  });
});

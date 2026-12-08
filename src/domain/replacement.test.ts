import { describe, expect, it } from 'vitest';

import { applyReplacements, applyReplacementsWithMap, deserializeRules, serializeRules } from './replacement';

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

describe('serializeRules / deserializeRules', () => {
  it('序列化往返一致', () => {
    const rules = [{ find: 'A', replace: 'B', isRegex: false }];
    expect(deserializeRules(serializeRules(rules))).toEqual(rules);
  });

  it('坏 JSON 返回空数组', () => {
    expect(deserializeRules('not-json')).toEqual([]);
  });
});

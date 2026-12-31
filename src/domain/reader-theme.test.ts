import { describe, expect, it } from 'vitest';

import { isReaderThemeKey, nextTheme, READER_THEMES, THEME_CYCLE } from './reader-theme';

describe('reader theme', () => {
  it('主题循环：四套主题顺序循环', () => {
    expect(nextTheme('paper')).toBe('green');
    expect(nextTheme('green')).toBe('white');
    expect(nextTheme('night')).toBe('paper');
  });

  it('四套主题 token 完整', () => {
    for (const tokens of Object.values(READER_THEMES)) {
      for (const prop of ['bg', 'bgHex', 'surface', 'text', 'muted', 'mutedHex', 'border', 'action', 'actionText', 'actionTextHex', 'highlightBg', 'accent']) {
        expect(tokens[prop as keyof typeof tokens]).toBeDefined();
      }
    }
  });

  it('isReaderThemeKey 校验', () => {
    expect(isReaderThemeKey('paper')).toBe(true);
    expect(isReaderThemeKey('dark')).toBe(false);
  });

  it('issue #242：actionTextHex 与 actionText 类名同色，且不等于 actionHex（否则主按钮图标隐形）', () => {
    for (const [key, tokens] of Object.entries(READER_THEMES)) {
      // actionText 是 text-[#XXXXXX] 或 text-white，取其十六进制色值
      const match = /^text-\[(#[0-9A-Fa-f]{6})\]$/.exec(tokens.actionText);
      const expected = match ? match[1].toUpperCase() : key === 'white' ? '#FFFFFF' : null;
      expect(expected, `${key}.actionText 应可解析`).not.toBeNull();
      expect(tokens.actionTextHex.toUpperCase()).toBe(expected);
      expect(tokens.actionTextHex.toUpperCase()).not.toBe(tokens.actionHex.toUpperCase());
    }
  });

  it('THEME_CYCLE 与 nextTheme 一致', () => {
    for (const key of THEME_CYCLE) {
      const index = THEME_CYCLE.indexOf(key);
      expect(nextTheme(key)).toBe(THEME_CYCLE[(index + 1) % THEME_CYCLE.length]);
    }
  });
});

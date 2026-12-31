import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

import { inlineColor, PALETTE_TOKENS } from './palette';

const require = createRequire(import.meta.url);
const tailwind = require('../../tailwind.config.js') as {
  theme: { extend: { colors: Record<string, string | Record<string, string>> } };
};
const colors = tailwind.theme.extend.colors;

describe('内联颜色取色表（issue #264）', () => {
  it('亮/暗取对应语义色的 DEFAULT / night', () => {
    const accent = colors.accent as Record<string, string>;
    const ink = colors.ink as Record<string, string>;
    const muted = colors.muted as Record<string, string>;
    const faint = colors.faint as Record<string, string>;
    expect(inlineColor('accent', 'light')).toBe(accent.DEFAULT);
    expect(inlineColor('accent', 'dark')).toBe(accent.night);
    expect(inlineColor('ink', 'light')).toBe(ink.DEFAULT);
    expect(inlineColor('ink', 'dark')).toBe(ink.night);
    expect(inlineColor('muted', 'light')).toBe(muted.DEFAULT);
    expect(inlineColor('muted', 'dark')).toBe(muted.night);
    expect(inlineColor('faint', 'light')).toBe(faint.DEFAULT);
    expect(inlineColor('faint', 'dark')).toBe(faint.night);
  });

  it('未确定明暗（null / undefined）落浅色，与 NativeWind 默认一致', () => {
    expect(inlineColor('accent', null)).toBe(inlineColor('accent', 'light'));
    expect(inlineColor('ink', undefined)).toBe(inlineColor('ink', 'light'));
  });

  it('色表全部色值与 tailwind.config.js 对齐（防两处漂移）', () => {
    for (const [token, pair] of Object.entries(PALETTE_TOKENS)) {
      if (token === 'switchOff') continue; // Switch 轨道色不在 tailwind 语义色内
      const def = colors[token] as Record<string, string>;
      expect(pair.light, `${token}.light`).toBe(def.DEFAULT);
      expect(pair.dark, `${token}.dark`).toBe(def.night);
    }
  });
});

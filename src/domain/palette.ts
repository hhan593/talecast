/**
 * 内联颜色取色表（issue #264）：
 * Ionicons 的 color、TextInput 的 placeholderTextColor、Switch 的 trackColor 是内联属性，
 * 走不了 NativeWind className 的 dark: 变体——此前到处硬编码浅色十六进制，
 * 深色模式下强调图标只有 2.80–3.37 对比度（#B5442D on raised-night）。
 * 统一从这里按系统明暗取色；色值必须与 tailwind.config.js 的语义色一致（有测试对齐）。
 */
export type ColorSchemeName = 'light' | 'dark' | null | undefined;

const TOKENS = {
  ink: { light: '#2C2822', dark: '#EAE3D5' },
  accent: { light: '#B5442D', dark: '#D4633F' },
  muted: { light: '#8C8272', dark: '#9C917E' },
  faint: { light: '#B3A992', dark: '#8A8173' },
  switchOff: { light: '#D3D1C7', dark: '#4A4238' },
} as const;

export type PaletteToken = keyof typeof TOKENS;

/** 按系统明暗取内联颜色；未确定（null/undefined）落浅色，与 NativeWind 默认一致 */
export function inlineColor(token: PaletteToken, scheme: ColorSchemeName): string {
  return TOKENS[token][scheme === 'dark' ? 'dark' : 'light'];
}

/** 测试对齐用：色表原样导出（只读） */
export const PALETTE_TOKENS = TOKENS;

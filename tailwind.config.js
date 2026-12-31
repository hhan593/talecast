/** @type {import('tailwindcss').Config} */
// NativeWind v4 web 要求 class 模式：css-interop 会手动 set colorScheme（media 模式下抛错，issue #93）
module.exports = {
  darkMode: 'class',
  content: ['./app/**/*.{js,jsx,ts,tsx}', './src/**/*.{js,jsx,ts,tsx}'],
  presets: [require('nativewind/preset')],
  theme: {
    extend: {
      colors: {
        // 墨韵纸感语义色（docs/design/2026-11-18-v0.2.0-spec.md）
        // 约定：*–night 为夜读（暖黑）对应值；screens 用 dark:* 变体切换
        paper: { DEFAULT: '#F6F1E7', night: '#171310' },
        card: { DEFAULT: '#FDFBF5', night: '#221D16' },
        raised: { DEFAULT: '#F1EADC', night: '#2A241C' },
        ink: { DEFAULT: '#2C2822', night: '#EAE3D5' },
        muted: { DEFAULT: '#8C8272', night: '#9C917E' },
        // issue #270：faint-night 由 #6E675C 提亮到 #8A8173（暗底 4.00–4.81；旧值仅 2.75–3.30）
        faint: { DEFAULT: '#B3A992', night: '#8A8173' },
        line: { DEFAULT: '#E6DECE', night: '#332C22' },
        accent: { DEFAULT: '#B5442D', deep: '#8F3018', night: '#D4633F', soft: '#F3E2DB', nightsoft: '#3A2A20' },
        // issue #286：gold 原值 #A98B4F 配白字仅 3.23:1（AA 需 4.5），加深深调 #86692F（白字 5.15:1，对 paper 4.58）
        // 并补 deep 供按压态（6.95:1）；night 保留给暗底点缀，白字压 #C9A96A 仅 2.24 不可当按钮底
        gold: { DEFAULT: '#86692F', deep: '#6E5626', night: '#C9A96A' },
        // issue #270：补 ok-night（暗底 6.74–7.45；ok 原值仅 2.76–3.05）
        ok: { DEFAULT: '#4A6B3F', night: '#86B072', soft: '#E7EFE4', nightsoft: '#25301F' },
        danger: { DEFAULT: '#B5442D', night: '#D4633F', soft: '#F6E3DC', nightsoft: '#3A2118' },
        playerbar: { DEFAULT: '#2C2822', night: '#1D1812' },
      },
      fontFamily: {
        serif: ['"Noto Serif SC"', '"Songti SC"', 'Georgia', 'serif'],
        // issue #204：阅读器「黑体」档此前映射到未定义的 font-sans，选了没有任何变化
        sans: ['"Noto Sans SC"', '"PingFang SC"', '"Microsoft YaHei"', 'sans-serif'],
      },
    },
  },
  plugins: [],
};

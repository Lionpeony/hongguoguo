/** @type {import('tailwindcss').Config} */
// 用正斜杠绝对路径，避免 Windows path.join 反斜杠破坏 glob、且不受进程 cwd 影响。
const root = __dirname.replace(/\\/g, '/');
module.exports = {
  content: [
    `${root}/index.html`,
    `${root}/src/**/*.{js,jsx,ts,tsx}`,
    `${root}/src/components/design/**/*.html`,
  ],
  corePlugins: { preflight: false },
  theme: {
    extend: {
      // 与放映厅 v4（暖黑 × 金色）共用一套色阶：工作台页不再混用冷灰/绯红。
      colors: {
        // 工作台浅色主题下 white 工具类切换为暖墨；影院舞台在 design-system.css 中重置为纯白。
        white: 'rgb(var(--ui-white-rgb) / <alpha-value>)',
        background: 'var(--surface-canvas)', surface: 'var(--surface-canvas)', 'surface-dim': 'var(--surface-canvas)',
        'surface-container-lowest': 'var(--surface-recessed)', 'surface-container-low': 'var(--surface-panel)',
        'surface-container': 'var(--surface-raised)', 'surface-container-high': 'var(--surface-hover)',
        'surface-container-highest': 'var(--surface-active)', 'surface-variant': 'var(--border-subtle)', 'surface-bright': 'var(--border-strong)',
        'on-surface': 'var(--text-primary)', 'on-surface-variant': 'var(--text-secondary)', 'on-background': 'var(--text-primary)',
        primary: 'var(--action-text)', 'primary-container': 'var(--action-primary)', 'on-primary-container': 'var(--text-on-gold)', 'on-primary': 'var(--text-on-gold)',
        secondary: 'var(--action-text)', 'secondary-container': 'var(--action-primary-strong)', 'on-secondary-container': 'var(--text-primary)',
        tertiary: 'var(--text-secondary)', 'tertiary-fixed': 'var(--text-primary)', 'tertiary-fixed-dim': 'var(--text-secondary)',
        outline: 'var(--border-strong)', 'outline-variant': 'var(--border-subtle)',
        error: 'var(--text-danger)', 'error-container': 'var(--danger-solid)',
        'inverse-surface': 'var(--text-primary)', 'inverse-on-surface': 'var(--surface-canvas)', 'surface-tint': 'var(--action-primary)',
      },
      borderRadius: { DEFAULT: '0.125rem', lg: '0.25rem', xl: '0.5rem', full: '0.75rem' },
      spacing: {
        gutter: '1rem', 'space-xs': '0.25rem', 'margin-md': '2rem', 'space-2xl': '4rem', margin: '1rem',
        'gutter-md': '1.5rem', 'margin-lg': '3.5rem', 'space-xl': '2.5rem', 'space-sm': '0.5rem',
        'space-md': '1rem', 'gutter-lg': '2rem', 'space-lg': '1.5rem',
      },
      fontFamily: {
        sans: ['var(--font-sans)'],
        display: ['var(--font-sans)'],
        'headline-lg': ['var(--font-sans)'],
        'headline-md': ['var(--font-sans)'],
        'headline-sm': ['var(--font-sans)'],
        'display-hero': ['var(--font-sans)'],
        'display-hero-mobile': ['var(--font-sans)'],
        'headline-lg-mobile': ['var(--font-sans)'],
        'title-md': ['var(--font-sans)'],
        'body-lg': ['var(--font-sans)'],
        'body-md': ['var(--font-sans)'],
        'label-md': ['var(--font-sans)'],
        'label-sm': ['var(--font-sans)'],
        'display-lg': ['var(--font-sans)'],
        'display-lg-mobile': ['var(--font-sans)'],
        'body-sm': ['var(--font-sans)'],
        'label-lg': ['var(--font-sans)'],
        'title-lg': ['var(--font-sans)'],
      },
      fontSize: {
        'headline-lg': ['32px', { lineHeight: '40px', letterSpacing: '-0.02em', fontWeight: '700' }],
        'headline-md': ['24px', { lineHeight: '32px', letterSpacing: '-0.01em', fontWeight: '600' }],
        'headline-sm': ['20px', { lineHeight: '28px', letterSpacing: '0em', fontWeight: '600' }],
        'headline-lg-mobile': ['26px', { lineHeight: '32px', letterSpacing: '-0.015em', fontWeight: '700' }],
        'display-hero': ['56px', { lineHeight: '64px', letterSpacing: '-0.03em', fontWeight: '700' }],
        'display-hero-mobile': ['36px', { lineHeight: '42px', letterSpacing: '-0.02em', fontWeight: '700' }],
        'title-md': ['18px', { lineHeight: '24px', fontWeight: '600' }],
        'body-lg': ['16px', { lineHeight: '24px', fontWeight: '400' }],
        'body-md': ['14px', { lineHeight: '20px', letterSpacing: '0.01em', fontWeight: '400' }],
        'label-md': ['13px', { lineHeight: '18px', letterSpacing: '0.02em', fontWeight: '600' }],
        'label-sm': ['11px', { lineHeight: '16px', letterSpacing: '0.06em', fontWeight: '700' }],
        'display-lg': ['48px', { lineHeight: '52px', letterSpacing: '-0.03em', fontWeight: '700' }],
        'display-lg-mobile': ['32px', { lineHeight: '36px', letterSpacing: '-0.02em', fontWeight: '700' }],
        'body-sm': ['12px', { lineHeight: '18px', letterSpacing: '0.01em', fontWeight: '400' }],
        'label-lg': ['14px', { lineHeight: '16px', letterSpacing: '0.02em', fontWeight: '600' }],
        'title-lg': ['18px', { lineHeight: '24px', letterSpacing: '0em', fontWeight: '600' }],
      },
      keyframes: {
        // 步进关键帧：在 240Hz 屏的 WebView 上，连续动画会把合成帧率顶到刷新率并持续占用 GPU 进程；
        // 改为离散步进后只在步点产生新帧，观感保留、常驻 CPU 明显下降。
        'hg-pulse-step': { '0%, 100%': { opacity: '1' }, '50%': { opacity: '0.5' } },
        'hg-spin-step': { to: { transform: 'rotate(360deg)' } },
      },
      animation: {
        pulse: 'hg-pulse-step 2s steps(20) infinite',
        spin: 'hg-spin-step 1s steps(24) infinite',
      },
    },
  },
  plugins: [],
};

/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        bg: 'var(--bg)',
        surface1: 'var(--surface-1)',
        surface2: 'var(--surface-2)',
        surface3: 'var(--surface-3)',
        line: 'var(--line)',
        lineStrong: 'var(--line-strong)',
        text: 'var(--text)',
        text2: 'var(--text-2)',
        text3: 'var(--text-3)',
        accent: 'var(--accent)',
        accentInk: 'var(--accent-ink)',
        accentSoft: 'var(--accent-soft)',
        info: 'var(--info)',
        risk0: 'var(--risk-0)',
        risk1: 'var(--risk-1)',
        risk2: 'var(--risk-2)',
        risk3: 'var(--risk-3)',
        risk4: 'var(--risk-4)',
        nodata: 'var(--nodata)',
        // Legacy aliases for not-yet-migrated code
        panel: 'var(--panel)',
        ink: 'var(--text)',
        navy: 'var(--accent)',
        muted: 'var(--text-muted)',
      },
      fontFamily: {
        sans: [
          'Barlow',
          'system-ui',
          '-apple-system',
          '"Segoe UI"',
          'Roboto',
          'Helvetica Neue',
          'Arial',
          'sans-serif',
        ],
        condensed: ['"Barlow Semi Condensed"', 'Barlow', 'system-ui', 'sans-serif'],
        mono: ['"IBM Plex Mono"', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'Consolas', 'monospace'],
      },
      borderRadius: {
        chip: 'var(--radius-chip)',
        card: 'var(--radius-card)',
        panel: 'var(--radius-panel)',
      },
      transitionDuration: {
        hover: 'var(--dur-hover)',
        panel: 'var(--dur-panel)',
        fit: 'var(--dur-fit)',
      },
      transitionTimingFunction: {
        ease: 'var(--ease)',
      },
      spacing: {
        topbar: 'var(--topbar-h)',
      },
      width: {
        panel: 'var(--panel-w)',
      },
      boxShadow: {
        card: 'var(--shadow-card)',
        pop: 'var(--shadow-pop)',
      },
    },
  },
  plugins: [],
};

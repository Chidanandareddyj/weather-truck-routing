/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        panel: 'var(--panel)',
        ink: 'var(--text)',
        navy: 'var(--accent)',
        line: 'var(--border)',
        muted: 'var(--text-muted)',
        risk0: 'var(--risk-0)',
        risk1: 'var(--risk-1)',
        risk2: 'var(--risk-2)',
        risk3: 'var(--risk-3)',
        risk4: 'var(--risk-4)',
      },
      fontFamily: {
        sans: [
          'Inter',
          'system-ui',
          '-apple-system',
          '"Segoe UI"',
          'Roboto',
          'Helvetica Neue',
          'Arial',
          'sans-serif',
        ],
      },
      boxShadow: {
        card: 'var(--shadow-card)',
        pop: 'var(--shadow-pop)',
      },
    },
  },
  plugins: [],
};

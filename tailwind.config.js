/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        brand: {
          primary: 'var(--color-primary, #0ea5e9)',
          'primary-hover': 'var(--color-primary-hover, #0284c7)',
          'primary-light': 'var(--color-primary-light, #38bdf8)',
          secondary: 'var(--color-secondary, #6366f1)',
          'secondary-hover': 'var(--color-secondary-hover, #4f46e5)',
          accent: 'var(--color-accent, #10b981)',
          'accent-hover': 'var(--color-accent-hover, #059669)',
          surface: 'var(--color-surface, #0b0f17)',
          card: 'var(--color-surface-card, #111827)',
          border: 'var(--color-surface-border, #1f2937)',
          cardhover: 'var(--color-surface-hover, #1e293b)',
        }
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', '-apple-system', 'BlinkMacSystemFont', 'Segoe UI', 'Roboto', 'sans-serif'],
        mono: ['JetBrains Mono', 'Fira Code', 'Consolas', 'monospace'],
      },
      animation: {
        'pulse-fast': 'pulse 1s cubic-bezier(0.4, 0, 0.6, 1) infinite',
        'spin-slow': 'spin 12s linear infinite',
      }
    },
  },
  plugins: [],
}

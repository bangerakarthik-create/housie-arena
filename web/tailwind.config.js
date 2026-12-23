/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        paper: '#F4F1EA',
        cream: '#FBF9F4',
        ink: '#14201D',
        'ink-soft': '#4A5753',
        line: '#E5DFD3',
        pine: {
          50: '#EEF6F3',
          100: '#D7EAE4',
          200: '#AFD5CA',
          300: '#7FB8A9',
          400: '#4A9584',
          500: '#1F7A68',
          600: '#0E6B5C',
          700: '#0B5549',
          800: '#0A443C',
          900: '#08362F',
        },
        gold: {
          50: '#FBF5E9',
          100: '#F5E6C8',
          200: '#EBCF97',
          300: '#DDB25F',
          400: '#D09A3C',
          500: '#C8963E',
          600: '#A8762A',
          700: '#855B20',
        },
        berry: '#B4433A',
      },
      fontFamily: {
        sans: ['Manrope', 'ui-sans-serif', 'system-ui', '-apple-system', 'Segoe UI', 'sans-serif'],
        display: ['Fraunces', 'Georgia', 'Cambria', 'serif'],
      },
      boxShadow: {
        card: '0 1px 2px rgba(20, 32, 29, 0.04), 0 8px 24px -12px rgba(20, 32, 29, 0.12)',
        lift: '0 2px 4px rgba(20, 32, 29, 0.05), 0 18px 40px -16px rgba(20, 32, 29, 0.22)',
      },
      keyframes: {
        pop: {
          '0%': { transform: 'scale(0.72)', opacity: '0' },
          '60%': { transform: 'scale(1.06)', opacity: '1' },
          '100%': { transform: 'scale(1)', opacity: '1' },
        },
        'slide-up': {
          '0%': { transform: 'translateY(8px)', opacity: '0' },
          '100%': { transform: 'translateY(0)', opacity: '1' },
        },
        'fade-in': {
          '0%': { opacity: '0' },
          '100%': { opacity: '1' },
        },
        'toast-in': {
          '0%': { transform: 'translateY(12px) scale(0.98)', opacity: '0' },
          '100%': { transform: 'translateY(0) scale(1)', opacity: '1' },
        },
        shimmer: {
          '0%': { backgroundPosition: '-200% 0' },
          '100%': { backgroundPosition: '200% 0' },
        },
      },
      animation: {
        pop: 'pop 360ms cubic-bezier(0.2, 0.9, 0.3, 1.15)',
        'slide-up': 'slide-up 260ms ease-out both',
        'fade-in': 'fade-in 220ms ease-out both',
        'toast-in': 'toast-in 240ms ease-out both',
      },
    },
  },
  plugins: [],
};

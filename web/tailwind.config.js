/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        brand: {
          50: '#fef2f2',
          100: '#fee2e2',
          200: '#fecaca',
          300: '#fca5a5',
          400: '#e0484c',
          500: '#c41e22',
          600: '#b91c1c',
          700: '#991b1b',
          800: '#7f1d1d',
          900: '#631717',
        },
      },
    },
  },
  plugins: [],
};

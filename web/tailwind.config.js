/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        brand: {
          50: '#fff5f2',
          100: '#ffe4dc',
          200: '#fec8ba',
          300: '#fca089',
          400: '#f86d4d',
          500: '#e6391e',
          600: '#c92a14',
          700: '#a61e0e',
          800: '#881b10',
          900: '#701a12',
        },
      },
    },
  },
  plugins: [],
};

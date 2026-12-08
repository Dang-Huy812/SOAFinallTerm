/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      colors: {
        background: '#F7FBFF',
        surface: '#FFFFFF',
        text: '#12263A',
        muted: '#52667A',
        primary: {
          DEFAULT: '#0369A1',
          dark: '#075985',
          soft: '#E0F2FE',
        },
        accent: {
          DEFAULT: '#FF7A59',
          soft: '#FFE8E1',
        },
        sun: {
          DEFAULT: '#FFC94A',
          soft: '#FEF3C7',
        },
        success: {
          DEFAULT: '#047857',
          soft: '#D1FAE5',
        },
        danger: {
          DEFAULT: '#C81E4A',
          dark: '#9F1239',
          soft: '#FFE4E8',
        },
      },
      fontFamily: {
        sans: ['"Be Vietnam Pro"', 'system-ui', '-apple-system', 'sans-serif'],
      },
      borderRadius: {
        card: '16px',
        input: '12px',
      },
      boxShadow: {
        soft: '0 10px 30px -10px rgba(3, 105, 161, 0.12), 0 2px 8px -2px rgba(18, 38, 58, 0.06)',
        'soft-lg': '0 18px 40px -12px rgba(3, 105, 161, 0.18), 0 4px 12px -2px rgba(18, 38, 58, 0.08)',
      },
    },
  },
  plugins: [],
};

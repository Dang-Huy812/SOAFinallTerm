/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      colors: {
        // Bảng màu Tạp chí lữ hành Đông Dương
        paper: '#F5F0E6',
        ivory: '#FCFAF5',
        ink: '#1F1D1A',
        ash: '#6B655C',
        lacquer: {
          DEFAULT: '#9B2C1F',
          dark: '#7D2218',
          soft: '#F5E7E4',
        },
        jade: {
          DEFAULT: '#1F4D45',
          dark: '#173B35',
          soft: '#E5EFEA',
        },
        brass: {
          DEFAULT: '#A8813C',
          soft: '#EFE7D6',
        },
      },
      fontFamily: {
        serif: ['"Playfair Display"', 'Georgia', 'serif'],
        sans: ['"Be Vietnam Pro"', 'system-ui', '-apple-system', 'sans-serif'],
      },
      borderRadius: {
        none: '0px',
        sm: '2px',
        DEFAULT: '2px',
      },
    },
  },
  plugins: [],
};

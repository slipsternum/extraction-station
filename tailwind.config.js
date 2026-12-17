module.exports = {
  content: ['./static/index.html', './static/app.js'],
  theme: {
    extend: {
      colors: {
        brew: {
          50: '#F7F1EB',
          100: '#EFE3D7',
          200: '#DCC4AC',
          500: '#8B5A3C',
          600: '#7A4B2F',
          700: '#5E3923',
        },
      },
      fontFamily: { sans: ['Inter', 'system-ui', 'sans-serif'] },
    },
  },
  plugins: [],
};

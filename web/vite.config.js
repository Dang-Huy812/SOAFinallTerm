import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Khi phát triển (npm run dev), chuyển tiếp mọi request /api/* tới api-gateway
// chạy trên máy host để không cần CORS; trong Docker thì nginx lo phần này.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:8080',
        changeOrigin: true,
      },
    },
  },
});

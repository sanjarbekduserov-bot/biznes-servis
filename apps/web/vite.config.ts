import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// VITE_PROXY_API berilsa (demo/docker), /v1 so'rovlari shu manzilga uzatiladi: veb va API bitta manzilda,
// telefon ham kompyuterning IP manzili orqali ochib sinay oladi.
const proxy = process.env.VITE_PROXY_API ? { '/v1': { target: process.env.VITE_PROXY_API, changeOrigin: false } } : undefined;

export default defineConfig({
  plugins: [react()],
  server: { port: 5173, proxy },
  preview: { proxy },
  build: { target: 'es2022', sourcemap: true },
});

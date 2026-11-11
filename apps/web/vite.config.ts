import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const proxy = { '/api': { target: process.env.API_PROXY_TARGET ?? 'http://127.0.0.1:3001' } };
export default defineConfig({
  plugins: [react()],
  server: { host: process.env.WEB_HOST ?? '127.0.0.1', port: Number(process.env.WEB_PORT ?? 5173), strictPort: true, proxy },
  preview: { host: '127.0.0.1', strictPort: true, proxy },
});

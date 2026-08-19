import path from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, './src'),
    },
  },
  server: {
    port: 5173,
    // The API is same-origin from the browser's point of view, so the session
    // cookie just works in development.
    proxy: {
      '/api': {
        // Lets isolated feature verification point at a disposable API without
        // disturbing the developer's normal server or its data directory.
        target: process.env['NOC_DEV_API_TARGET'] ?? 'http://localhost:4000',
        changeOrigin: true,
      },
    },
  },
});

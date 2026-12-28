import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath, URL } from 'node:url';

export default defineConfig({
  root: 'src/client',
  publicDir: '../../public',
  plugins: [react()],
  resolve: {
    alias: {
      '@shared': fileURLToPath(new URL('./src/shared', import.meta.url)),
    },
  },
  build: {
    outDir: '../../dist/client',
    emptyOutDir: true,
    // The Content-Security-Policy in public/_headers blocks data: fonts.
    assetsInlineLimit: 0,
  },
  server: {
    port: 5173,
    proxy: {
      // Keep the browser's Host, or the Worker's Origin check rejects every change.
      '/api': { target: 'http://localhost:8787', changeOrigin: false },
    },
  },
});

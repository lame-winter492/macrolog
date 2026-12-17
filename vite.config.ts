import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';

export default defineConfig({
  root: 'ui',
  plugins: [preact()],
  build: { outDir: '../dist', emptyOutDir: true },
  // Fixed port so the Tauri dev window can find it; /api goes to the Rust web server.
  server: {
    port: 5173,
    strictPort: true,
    proxy: { '/api': 'http://127.0.0.1:7878' },
  },
  clearScreen: false,
});

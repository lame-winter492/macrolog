import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';

// `vite build --mode pages` makes the static GitHub Pages build: served under /macrolog/,
// with data kept in the browser (ui/src/local.ts) instead of the Rust server.
export default defineConfig(({ mode }) => ({
  root: 'ui',
  base: mode === 'pages' ? '/macrolog/' : '/',
  define: { __LOCAL_STORAGE__: JSON.stringify(mode === 'pages') },
  plugins: [preact()],
  build: { outDir: '../dist', emptyOutDir: true },
  // Fixed port so the Tauri dev window can find it; /api goes to the Rust web server.
  server: {
    port: 5173,
    strictPort: true,
    proxy: { '/api': 'http://127.0.0.1:7878' },
  },
  clearScreen: false,
}));

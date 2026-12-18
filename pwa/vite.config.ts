import { defineConfig, loadEnv, type Plugin } from 'vite';
import preact from '@preact/preset-vite';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { macrologPwa } from './scripts/pwa.ts';

// Made by `npm run wasm`, only for the Pages build.
const downloads = ['macrolog.wasm', 'foods.bin'];

/** Changes with the content. Part of the address, so browsers don't keep an old file. */
function version(file: string, pages: boolean) {
  const path = `ui/public/${file}`;
  if (!pages) return '';
  if (!existsSync(path)) throw new Error(`${path} is missing. Run \`npm run wasm\` first.`);
  return createHash('sha256').update(readFileSync(path)).digest('hex').slice(0, 12);
}

/** The server and the desktop app have their own engine and food table. */
function withoutDownloads(): Plugin {
  let out = '';
  return {
    name: 'without-downloads',
    apply: 'build',
    configResolved(config) {
      out = resolve(config.root, config.build.outDir);
    },
    closeBundle() {
      for (const f of downloads) rmSync(`${out}/${f}`, { force: true });
    },
  };
}

// `vite build --mode pages` makes the static GitHub Pages build: served under /macrolog/,
// with data kept in the browser (ui/src/local.ts) instead of the Rust server.
export default defineConfig(({ mode }) => {
  const pages = mode === 'pages';
  const mobile = mode === 'mobile';
  const embedded = pages || mobile;
  const wasmVersion = version('macrolog.wasm', embedded);
  const foodsVersion = version('foods.bin', embedded);
  return {
    root: 'ui',
    base: pages ? '/macrolog/' : '/',
    define: {
      __LOCAL_STORAGE__: JSON.stringify(embedded),
      __NATIVE_MOBILE__: JSON.stringify(mobile),
      __PWA__: JSON.stringify(pages),
      __WASM_VERSION__: JSON.stringify(wasmVersion),
      __FOODS_VERSION__: JSON.stringify(foodsVersion),
    },
    plugins: [preact(), ...(pages ? [macrologPwa(wasmVersion, foodsVersion)] : []), ...(embedded ? [] : [withoutDownloads()])],
    build: mobile ? {
      outDir: '../dist-mobile', emptyOutDir: true, assetsInlineLimit: 100_000_000,
      cssCodeSplit: false, rollupOptions: { output: { codeSplitting: false } },
    } : { outDir: '../dist', emptyOutDir: true },
    // Fixed port so the Tauri dev window can find it;
    // /api goes to the Rust web server, on the port in MACROLOG_PORT.
    server: {
      port: 5173,
      strictPort: true,
      proxy: { '/api': `http://127.0.0.1:${loadEnv(mode, '.', 'MACROLOG_').MACROLOG_PORT ?? 7878}` },
    },
    clearScreen: false,
  };
});

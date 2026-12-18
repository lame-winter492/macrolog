import { createHash } from 'node:crypto';
import { copyFileSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Plugin } from 'vite';

const icons = [180, 192, 512];
const file = (size: number) => `icon-${size}.png`;

export function macrologPwa(wasmVersion: string, foodsVersion: string): Plugin {
  let out: string;
  let source: string;
  let assetsDir: string;
  let base: string;
  let building: boolean;
  return {
    name: 'macrolog-pwa',
    configResolved(config) {
      out = resolve(config.root, config.build.outDir);
      source = resolve(config.root, 'pwa');
      assetsDir = config.build.assetsDir;
      base = config.base;
      building = config.command === 'build';
    },
    transformIndexHtml(html, { server }) {
      // The public manifest and worker only exist in the built Pages output.
      // Keep using the production UI styles in the scoped Pages dev server.
      return {
        html: html.replace('<html lang="en">', '<html class="web-pwa" lang="en">'),
        tags: server ? [] : [
          { tag: 'link', attrs: { rel: 'manifest', href: base + 'manifest.webmanifest' }, injectTo: 'head' },
          { tag: 'link', attrs: { rel: 'apple-touch-icon', sizes: '180x180', href: base + 'icon-180.png' }, injectTo: 'head' },
        ],
      };
    },
    closeBundle() {
      if (!building) return;
      for (const size of icons) copyFileSync(resolve(source, file(size)), resolve(out, file(size)));
      const manifest = {
        id: './',
        name: 'Macrolog',
        short_name: 'Macrolog',
        description: 'A private, on-device food diary.',
        start_url: './',
        scope: './',
        display: 'standalone',
        background_color: '#17181a',
        theme_color: '#17181a',
        icons: [192, 512].map((size) => ({ src: file(size), sizes: `${size}x${size}`, type: 'image/png', purpose: 'any' })),
      };
      writeFileSync(resolve(out, 'manifest.webmanifest'), JSON.stringify(manifest, null, 2) + '\n');

      const assets = readdirSync(resolve(out, assetsDir), { withFileTypes: true })
        .filter((entry) => entry.isFile() && !entry.name.endsWith('.map'))
        .map((entry) => `${assetsDir}/${entry.name}`).sort();
      const precache = [
        'index.html', 'manifest.webmanifest', 'icon.svg', 'phosphor-icons-LICENSE.txt', ...icons.map(file), ...assets,
        `macrolog.wasm?v=${wasmVersion}`, `foods.bin?v=${foodsVersion}`,
      ];
      const worker = readFileSync(resolve(source, 'sw.js'), 'utf8');
      const hash = createHash('sha256').update(worker);
      for (const path of precache) hash.update(path).update(readFileSync(resolve(out, path.split('?')[0])));
      const version = hash.digest('hex').slice(0, 20);
      writeFileSync(resolve(out, 'sw.js'), `const VERSION = "${version}";\nconst SHELL = ${JSON.stringify(precache)};\n${worker}`);
    },
  };
}

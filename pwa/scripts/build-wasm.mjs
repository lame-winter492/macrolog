// Builds the engine for the browser: ui/public/macrolog.wasm. Also copies the food table there.
// Needs Rust with `rustup target add wasm32-unknown-unknown`.

import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

const root = join(import.meta.dirname, '..');
const target = 'wasm32-unknown-unknown';
const args = ['build', '-p', 'macrolog-wasm', '--target', target, '--profile', 'wasm', '--locked'];
// The build ends up in one place, whatever the environment says.
const env = { ...process.env, CARGO_TARGET_DIR: join(root, 'target') };
const { status, error } = spawnSync('cargo', args, { cwd: root, stdio: 'inherit', env });
if (error) console.error(`Can't run cargo: ${error.message}`);
if (status !== 0) {
  console.error(`The browser engine wasn't built. Is the target installed? rustup target add ${target}`);
  process.exit(1);
}

const out = join(root, 'ui/public');
mkdirSync(out, { recursive: true });
for (const [from, name] of [
  [`target/${target}/wasm/macrolog_wasm.wasm`, 'macrolog.wasm'],
  ['data/foods.bin', 'foods.bin'],
]) {
  copyFileSync(join(root, from), join(out, name));
  const bytes = readFileSync(join(out, name));
  console.log(`ui/public/${name}: ${Math.round(bytes.length / 1024)} KB, ${Math.round(gzipSync(bytes).length / 1024)} KB gzipped`);
}

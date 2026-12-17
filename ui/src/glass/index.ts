/*
 * Real Liquid Glass (liquid-rust on WebGPU) behind the floating controls.
 *
 * The page lives inside <canvas content="drawable">. On every rendering update the
 * browser fires `paint`; we draw the page into liquid-rust's content texture with
 * GPUQueue.drawElementImageToTexture (HTML-in-Canvas, Chromium 14x+ and WebView2), then
 * liquid-rust refracts it through the glass shapes and presents to the same canvas.
 *
 * Glass shapes follow the elements marked `data-glass` (outside the canvas). Their own
 * background is dropped in glass mode, so their labels sit directly on the glass.
 * Where any of this is missing, the app renders as a normal page with solid surfaces.
 */
import { motionPref, reducedMotion } from '../anim';

type Layer = import('./pkg/macrolog_glass').GlassLayer;

const PREF_KEY = 'glass';
export type GlassPref = 'on' | 'off';
export const glassPref = (): GlassPref => (localStorage.getItem(PREF_KEY) === 'off' ? 'off' : 'on');
export const setGlassPref = (p: GlassPref) => localStorage.setItem(PREF_KEY, p);

/** The browser can draw HTML into WebGPU textures. */
export function glassSupported(): boolean {
  const g = globalThis as any;
  return (
    'gpu' in navigator &&
    typeof g.GPUQueue === 'function' &&
    'drawElementImageToTexture' in g.GPUQueue.prototype &&
    'requestPaint' in HTMLCanvasElement.prototype &&
    'updateElementGeometry' in HTMLCanvasElement.prototype
  );
}

/** Scrolls the page, whether it is the window or the glass page. */
export function scrollPageTo(top: number) {
  const page = document.querySelector('.glass-page');
  (page ?? window).scrollTo({ top, behavior: reducedMotion() ? 'auto' : 'smooth' });
}

interface Tracked {
  id: number;
  key: string;
}

/** Starts the glass on `canvas`, drawing `page`. Resolves to a stop function. */
export async function startGlass(canvas: HTMLCanvasElement, page: HTMLElement): Promise<() => void> {
  const mod = await import('./pkg/macrolog_glass.js');
  await mod.default();

  const dpr = () => window.devicePixelRatio || 1;
  const fit = () => {
    canvas.width = Math.max(1, Math.round(innerWidth * dpr()));
    canvas.height = Math.max(1, Math.round(innerHeight * dpr()));
  };
  fit();
  const layer: Layer = await mod.GlassLayer.create(canvas, dpr());
  const queue = layer.queue() as any;
  let texture = layer.contentTexture() as any;
  const tracked = new Map<HTMLElement, Tracked>();
  const cv = canvas as any;
  let animating = false;
  let last = performance.now();
  let pageDirty = true;

  const media = {
    dark: matchMedia('(prefers-color-scheme: dark)'),
    transparency: matchMedia('(prefers-reduced-transparency: reduce)'),
    contrast: matchMedia('(prefers-contrast: more)'),
  };

  // Glass follows every visible [data-glass] element; it materializes when one appears
  // (or turns data-glass="on") and dissolves when it goes away.
  const syncGlass = () => {
    const seen = new Set<HTMLElement>();
    for (const el of document.querySelectorAll<HTMLElement>('[data-glass]')) {
      if (el.dataset.glass === 'off' || el.getClientRects().length === 0) continue;
      seen.add(el);
      const r = el.getBoundingClientRect();
      const corner = parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0;
      const radius = corner >= r.height / 2 - 0.5 ? -1 : corner;
      const key = `${r.x},${r.y},${r.width},${r.height},${radius}`;
      const t = tracked.get(el);
      if (!t) {
        tracked.set(el, { id: layer.add(r.x, r.y, r.width, r.height, radius, el.dataset.glassPress !== 'off'), key });
      } else if (t.key !== key) {
        layer.setFrame(t.id, r.x, r.y, r.width, r.height);
        t.key = key;
      }
    }
    for (const [el, t] of tracked) {
      if (!seen.has(el)) {
        layer.remove(t.id);
        tracked.delete(el);
      }
    }
  };

  cv.onpaint = (e: { changedElements?: Element[] }) => {
    if (pageDirty || !e.changedElements || e.changedElements.length > 0) {
      queue.drawElementImageToTexture({ source: page }, { texture, size: [canvas.width, canvas.height] });
      // Lets clicks, scrolling and the accessibility tree reach the page through the canvas.
      cv.updateElementGeometry(page, { canvasTransform: new DOMMatrix().scaleSelf(dpr(), dpr()) });
      layer.contentChanged();
      pageDirty = false;
    }
    layer.setAppearance(
      media.dark.matches,
      reducedMotion() && motionPref() !== 'on',
      media.transparency.matches,
      media.contrast.matches,
    );
    syncGlass();
    const now = performance.now();
    const dt = animating ? Math.min((now - last) / 1000, 1 / 20) : 1 / 60;
    last = now;
    animating = layer.frame(dt);
    if (animating) cv.requestPaint();
  };

  const repaint = () => cv.requestPaint();
  const onResize = () => {
    fit();
    layer.resize(canvas.width, canvas.height, dpr());
    texture = layer.contentTexture();
    pageDirty = true;
    repaint();
  };

  // Things outside the canvas (the tab highlight, the summary pill) change without the
  // page changing, so watch them too.
  const mo = new MutationObserver(repaint);
  mo.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['data-glass', 'class', 'style'], childList: true });

  // Pressing a glass control gives it liquid-rust's press glow and growth.
  let pressed = false;
  const down = (e: PointerEvent) => {
    if ((e.target as Element | null)?.closest?.('[data-glass]') && layer.pointerDown(e.clientX, e.clientY)) {
      pressed = true;
      repaint();
    }
  };
  const move = (e: PointerEvent) => {
    if (pressed) {
      layer.pointerMove(e.clientX, e.clientY);
      repaint();
    }
  };
  const up = () => {
    if (pressed) {
      pressed = false;
      layer.pointerUp();
      repaint();
    }
  };

  addEventListener('resize', onResize);
  addEventListener('pointerdown', down, true);
  addEventListener('pointermove', move, true);
  addEventListener('pointerup', up, true);
  addEventListener('pointercancel', up, true);
  for (const m of Object.values(media)) m.addEventListener('change', repaint);
  repaint();

  return () => {
    cv.onpaint = null;
    mo.disconnect();
    removeEventListener('resize', onResize);
    removeEventListener('pointerdown', down, true);
    removeEventListener('pointermove', move, true);
    removeEventListener('pointerup', up, true);
    removeEventListener('pointercancel', up, true);
    for (const m of Object.values(media)) m.removeEventListener('change', repaint);
    layer.free();
  };
}

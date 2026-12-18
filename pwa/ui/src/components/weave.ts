// Geometry of the cloth: where each band and each stripe goes, in whole device pixels.
// Pure, so it can be tested without a browser.
import type { EnergyShare } from '../api';

export const PARTS = ['protein', 'carbs', 'fat', 'other', 'unknown'] as const;
export type Part = (typeof PARTS)[number];

export interface Band {
  kcal: number;
  share: EnergyShare;
  meal_id: number;
  id?: number | string;
  label?: string;
}
export interface Stripe {
  part: Part;
  x: number;
  w: number;
}
export interface Woven {
  key: string;
  index: number;
  y: number;
  h: number;
  stripes: Stripe[];
}

/** Rounds to whole device pixels. */
export const snapper = (dpr: number) => (v: number) => Math.round(v * dpr) / dpr;

/** Stripes for one share: always in the same order, parts under 0.5% left out, real gaps between. */
export function stripes(share: EnergyShare, width: number, gap: number, dpr: number): Stripe[] {
  const snap = snapper(dpr);
  let kept = PARTS.filter((p) => share[p] >= 0.005);
  if (!kept.length) kept = ['unknown'];
  const g = Math.max(snap(gap), 1 / dpr);
  const room = width - g * (kept.length - 1);
  const least = Math.max(1, 1 / dpr);
  const sum = kept.reduce((s, p) => s + (share[p] || 1), 0);
  // A thin stripe still gets one pixel; the widest one pays for it.
  const w = kept.map((p) => Math.max(least, ((share[p] || 1) / sum) * room));
  const extra = w.reduce((a, b) => a + b, 0) - room;
  w[w.indexOf(Math.max(...w))] -= extra;
  const out: Stripe[] = [];
  let x = 0;
  kept.forEach((part, i) => {
    const left = snap(x);
    const right = i === kept.length - 1 ? width : snap(x + w[i]);
    out.push({ part, x: left, w: Math.max(right - left, 1 / dpr) });
    x += w[i] + g;
  });
  return out;
}

export interface WeaveOptions {
  width: number;
  height: number;
  /** kcal at the full height. */
  domain: number;
  dpr: number;
  /** Gap below a band, inside a meal and after one. Taken out of the band, so totals stay true. */
  gap: number;
  mealGap: number;
  stripeGap: number;
  /** Smallest height a band is drawn with. */
  least: number;
}

/**
 * Bands from the top down in the list's order. The bottom edge of the last band is the day's
 * total; room that tiny bands need to stay visible comes out of the large ones.
 */
export function weave(bands: Band[], o: WeaveOptions): Woven[] {
  const snap = snapper(o.dpr);
  const list = bands.map((b, index) => ({ b, index })).filter(({ b }) => b.kcal > 0);
  if (!list.length || !(o.domain > 0)) return [];
  const gaps = list.map(({ b }, i) => (i === list.length - 1 ? 0 : b.meal_id === list[i + 1].b.meal_id ? o.gap : o.mealGap));
  const slot = list.map(({ b }) => (b.kcal / o.domain) * o.height);
  const need = gaps.map((g) => g + o.least);
  const short = slot.reduce((s, v, i) => s + Math.max(0, need[i] - v), 0);
  const spare = slot.reduce((s, v, i) => s + Math.max(0, v - need[i]), 0);
  const k = spare > 0 ? Math.max(0, 1 - short / spare) : 0;
  let y = 0;
  return list.map(({ b, index }, i) => {
    const size = slot[i] < need[i] ? need[i] : need[i] + (slot[i] - need[i]) * k;
    const top = snap(y);
    const bottom = snap(y + size - gaps[i]);
    y += size;
    return {
      key: String(b.id ?? `#${index}`),
      index,
      y: top,
      h: Math.max(bottom - top, o.least >= 1 ? snap(o.least) : 1 / o.dpr),
      stripes: stripes(b.share, o.width, o.stripeGap, o.dpr),
    };
  });
}

/** Scale of the hero: a bit of air under the target, and everything eaten always fits. */
export const heroDomain = (eaten: number, target: number | null) =>
  target && target > 0 ? Math.max(target * 1.04, eaten) : Math.max(eaten * 1.2, 2000);

/** x positions of vertical threads inside [from, to), on the same grid for the whole cloth. */
export function threads(from: number, to: number, step: number, dpr: number): number[] {
  const snap = snapper(dpr);
  const out: number[] = [];
  for (let i = Math.ceil(from / step); i * step < to; i++) {
    const x = snap(i * step);
    if (x >= from && x < to) out.push(x);
  }
  return out;
}

/** 45° lines that fill a box, as one path. The box clips them. */
export function hatch(w: number, h: number, step: number): string {
  const d: string[] = [];
  const s = step * Math.SQRT2;
  for (let x = -h - s + (((w + h) % s) / 2); x < w + s; x += s) d.push(`M${x.toFixed(2)} ${h + 1}l${h + 2} ${-(h + 2)}`);
  return d.join('');
}

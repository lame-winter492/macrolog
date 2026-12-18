// Everything that turns a number into text or text into a number. The engine sends unrounded
// values; they are rounded here, once, half away from zero (what Intl does by default).
// No imports at run time, so Node can test this file as it is.
import type { Amount, Settings, Unit } from './api';

export type NumberStyle = 'system' | 'comma' | 'point';
const KEY = 'numbers';
const KJ_PER_KCAL = 4.184;
const KG_PER_LB = 0.4536;
const CM_PER_IN = 2.54;
const LB_PER_ST = 14;

const hasStorage = typeof localStorage !== 'undefined';
const locales: Record<NumberStyle, string | undefined> = { system: undefined, comma: 'de-DE', point: 'en-GB' };

let style: NumberStyle = readStyle();
let units: Pick<Settings, 'energy_unit' | 'weight_unit' | 'height_unit'> = {
  energy_unit: 'kcal',
  weight_unit: 'kg',
  height_unit: 'cm',
};
let cache = new Map<string, Intl.NumberFormat>();

function readStyle(): NumberStyle {
  const v = hasStorage ? localStorage.getItem(KEY) : null;
  return v === 'comma' || v === 'point' ? v : 'system';
}
export const numberStyle = () => style;
export function setNumberStyle(s: NumberStyle) {
  style = s;
  cache = new Map();
  if (hasStorage) localStorage.setItem(KEY, s);
}
export function setUnits(s: typeof units) {
  units = { energy_unit: s.energy_unit, weight_unit: s.weight_unit, height_unit: s.height_unit };
}
export const unitPrefs = () => units;

/** At most `max` decimals, at least `min`. Never "-0". Negative numbers get a real minus sign. */
export function num(n: number, max = 0, min = 0, grouping = true): string {
  const key = `${max},${min},${grouping}`;
  let f = cache.get(key);
  if (!f) {
    f = new Intl.NumberFormat(locales[style], {
      maximumFractionDigits: max,
      minimumFractionDigits: min,
      useGrouping: grouping,
      numberingSystem: 'latn',
    });
    cache.set(key, f);
  }
  const s = f.format(Math.abs(n));
  return n < 0 && /[1-9]/.test(s) ? `−${s}` : s;
}
/** With a sign in front, also for gains. */
export const signed = (n: number, max = 0) => {
  const s = num(n, max);
  return n > 0 && /[1-9]/.test(s) ? `+${s}` : s;
};

// ---- energy ----

export const energyUnit = () => (units.energy_unit === 'kj' ? 'kJ' : 'kcal');
export const toEnergy = (kcal: number) => (units.energy_unit === 'kj' ? kcal * KJ_PER_KCAL : kcal);
export const fromEnergy = (shown: number) => (units.energy_unit === 'kj' ? shown / KJ_PER_KCAL : shown);
/** "1,980" */
export const energy = (kcal: number) => num(toEnergy(kcal));
/** "1,980 kcal" */
export const energyText = (kcal: number) => `${energy(kcal)}\u00a0${energyUnit()}`;

// ---- grams ----

/** Rows: one decimal at most. */
export const grams = (g: number) => num(g, 1);
/** Totals and targets: whole. */
export const gramsTotal = (g: number) => num(g);
/** Label values: small amounts of salt and the like keep two decimals. */
export const labelGrams = (g: number) => num(g, g < 1 ? 2 : 1);
/** For spoken text: "88 of 112 g". */
export const percent = (p: number) => `${num(p)}%`;

// ---- body weight, height, lengths ----

export const toWeight = (kg: number) => (units.weight_unit === 'kg' ? kg : kg / KG_PER_LB);
export const fromWeight = (shown: number) => (units.weight_unit === 'kg' ? shown : shown * KG_PER_LB);
/** Unit of toWeight(): stones are handled as pounds and split for display. */
export const weightUnit = () => (units.weight_unit === 'kg' ? 'kg' : 'lb');

export function toStones(kg: number): { st: number; lb: number } {
  const lb = Math.round((kg / KG_PER_LB) * 10) / 10;
  const st = Math.floor(lb / LB_PER_ST);
  return { st, lb: Math.round((lb - st * LB_PER_ST) * 10) / 10 };
}
export const fromStones = (st: number, lb: number) => (st * LB_PER_ST + lb) * KG_PER_LB;

/** "81.4 kg", "179.5 lb" or "12 st 11.5 lb". Always one decimal, so a column lines up. */
export function weightText(kg: number): string {
  if (units.weight_unit === 'st') {
    const { st, lb } = toStones(kg);
    return `${num(st)}\u00a0st ${num(lb, 1)}\u00a0lb`;
  }
  return `${num(toWeight(kg), 1, 1)}\u00a0${weightUnit()}`;
}
/** A difference or a rate. Stones are too coarse for these, so they use pounds. */
export const weightDelta = (kg: number, max = 1) => `${num(toWeight(Math.abs(kg)), max)}\u00a0${weightUnit()}`;

export function toFeet(cm: number): { ft: number; inch: number } {
  const total = Math.round(cm / CM_PER_IN);
  return { ft: Math.floor(total / 12), inch: total % 12 };
}
export const fromFeet = (ft: number, inch: number) => (ft * 12 + inch) * CM_PER_IN;
export function heightText(cm: number): string {
  if (units.height_unit === 'ft') {
    const { ft, inch } = toFeet(cm);
    return `${ft}\u00a0ft ${inch}\u00a0in`;
  }
  return `${num(cm)}\u00a0cm`;
}
export const lengthUnit = () => (units.height_unit === 'ft' ? 'in' : 'cm');
export const toLength = (cm: number) => (units.height_unit === 'ft' ? cm / CM_PER_IN : cm);
export const fromLength = (shown: number) => (units.height_unit === 'ft' ? shown * CM_PER_IN : shown);
export const lengthText = (cm: number) => `${num(toLength(cm), 1)}\u00a0${lengthUnit()}`;

// ---- amounts ----

/** Words for units, set with the language (strings/index.ts). */
export interface UnitWords {
  portion: string;
  serving: string;
  servings: string;
  cup: string;
  cups: string;
  short: Record<Exclude<Unit, 'portion' | 'serving' | 'cup'>, string>;
}
let words: UnitWords = {
  portion: 'portion', serving: 'serving', servings: 'servings', cup: 'cup', cups: 'cups',
  short: { g: 'g', kg: 'kg', oz: 'oz', lb: 'lb', ml: 'ml', l: 'l', tsp: 'tsp', tbsp: 'tbsp', fl_oz: 'fl oz' },
};
export const setWords = (w: UnitWords) => {
  words = w;
};
/** For unit menus: "g", "servings". */
export const unitName = (u: Exclude<Unit, 'portion'>) =>
  u === 'serving' ? words.servings : u === 'cup' ? words.cups : words.short[u];

/** "250 g", "1 serving", "2 servings", "1 slice", "2 x slice" (with a real multiplication sign) */
export function amountText(a: Amount, label: string | null): string {
  const q = num(a.quantity, 2);
  const one = a.quantity === 1;
  if (a.unit === 'portion' || (a.unit === 'serving' && label)) {
    const name = label ?? words.portion;
    return one ? `1\u00a0${name}` : `${q}\u00a0× ${name}`;
  }
  if (a.unit === 'serving') return `${q}\u00a0${one ? words.serving : words.servings}`;
  if (a.unit === 'cup') return `${q}\u00a0${one ? words.cup : words.cups}`;
  return `${q}\u00a0${words.short[a.unit]}`;
}
export const millilitres = (ml: number) => `${num(ml)}\u00a0ml`;

// ---- reading what someone typed ----

/**
 * Comma and point are both decimal signs. `grouped` fields (kcal, kJ, ml, whole numbers) read
 * digits in threes as thousands, so "1.234" and "1,234" are 1234 there and 1.234 elsewhere.
 * Returns null for empty and NaN for text that isn't a number.
 */
export function parseNumber(text: string, grouped = false): number | null {
  let t = text.trim().replace(/[\s\u00a0\u202f'’]/g, '').replace(/−/g, '-');
  if (!t) return null;
  const last = Math.max(t.lastIndexOf(','), t.lastIndexOf('.'));
  const kinds = new Set(t.replace(/[^.,]/g, ''));
  const groups = /^[+-]?\d{1,3}([.,])\d{3}(\1\d{3})*$/.test(t);
  if (kinds.size === 2) {
    // Both signs: the last one is the decimal sign, the other groups thousands.
    t = `${t.slice(0, last).replace(/[.,]/g, '')}.${t.slice(last + 1)}`;
  } else if (groups && (grouped || (t.match(/[.,]/g) ?? []).length > 1)) {
    t = t.replace(/[.,]/g, '');
  } else {
    t = t.replace(',', '.');
  }
  return /^[+-]?(\d+\.?\d*|\.\d+)$/.test(t) ? Number(t) : NaN;
}

/** How a field shows a value after reading it. parseNumber reads it back to the same number. */
export const fieldText = (n: number | null, grouped = false, max = 2): string =>
  n === null || Number.isNaN(n) ? '' : num(n, max, 0, grouped).replace('−', '-');

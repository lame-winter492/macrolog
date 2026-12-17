import type { Food, Macros, Meal, Unit } from './api';

export const MEALS: { id: Meal; label: string }[] = [
  { id: 'breakfast', label: 'Breakfast' },
  { id: 'lunch', label: 'Lunch' },
  { id: 'dinner', label: 'Dinner' },
  { id: 'snacks', label: 'Snacks' },
];

export const MACROS = [
  { key: 'protein', label: 'Protein', short: 'P' },
  { key: 'carbs', label: 'Carbs', short: 'C' },
  { key: 'fat', label: 'Fat', short: 'F' },
] as const;

export function isoDate(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function today(): string {
  return isoDate(new Date());
}

export function parseDate(s: string): Date {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function addDays(s: string, n: number): string {
  const d = parseDate(s);
  d.setDate(d.getDate() + n);
  return isoDate(d);
}

export function prettyDate(s: string): string {
  const t = today();
  if (s === t) return 'Today';
  if (s === addDays(t, -1)) return 'Yesterday';
  if (s === addDays(t, 1)) return 'Tomorrow';
  return parseDate(s).toLocaleDateString(undefined, {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
    year: s.slice(0, 4) === t.slice(0, 4) ? undefined : 'numeric',
  });
}

/** Whole calories, macros to one decimal (dropping a trailing .0). */
export const kcal = (n: number) => Math.round(n).toLocaleString();
export const grams = (n: number) => {
  const r = Math.round(n * 10) / 10;
  return r.toLocaleString(undefined, { maximumFractionDigits: 1 });
};

export function unitsFor(f: Food): Unit[] {
  if (f.serving_g) return f.basis === 'serving' ? ['serving', 'g'] : ['g', 'serving'];
  return [f.basis === 'serving' ? 'serving' : 'g'];
}

export function unitLabel(u: Unit, f?: Food | null, qty = 1): string {
  if (u === 'g') return 'g';
  const label = f?.serving_label?.trim();
  if (label) return `× ${label}`;
  return qty === 1 ? 'serving' : 'servings';
}

export function defaultQuantity(f: Food, u: Unit): number {
  if (u === 'serving') return 1;
  return f.serving_g ? Math.round(f.serving_g) : 100;
}

/** Same math as the Rust core, used for previews before saving. */
export function macrosFor(f: Food, qty: number, unit: Unit): Macros | null {
  if (!(qty > 0)) return null;
  let factor: number;
  if (f.basis === 'per100g' && unit === 'g') factor = qty / 100;
  else if (f.basis === 'per100g' && f.serving_g) factor = (qty * f.serving_g) / 100;
  else if (f.basis === 'serving' && unit === 'serving') factor = qty;
  else if (f.basis === 'serving' && f.serving_g) factor = qty / f.serving_g;
  else return null;
  return { kcal: f.kcal * factor, protein: f.protein * factor, carbs: f.carbs * factor, fat: f.fat * factor };
}

export function basisLabel(f: Food): string {
  if (f.basis === 'per100g') return 'per 100 g';
  const label = f.serving_label?.trim();
  if (label && f.serving_g) return `per ${label} (${grams(f.serving_g)} g)`;
  if (label) return `per ${label}`;
  if (f.serving_g) return `per serving (${grams(f.serving_g)} g)`;
  return 'per serving';
}

export function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

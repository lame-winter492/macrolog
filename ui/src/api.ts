// Talks to the Rust core: through a Tauri command in the desktop app, over HTTP in the browser.
// The static GitHub Pages build answers the same calls in the browser instead (local.ts).
import { invoke } from '@tauri-apps/api/core';

export type Basis = 'per100g' | 'serving';
export type Unit = 'g' | 'serving';
export type Meal = 'breakfast' | 'lunch' | 'dinner' | 'snacks';

export interface Macros {
  kcal: number;
  protein: number;
  carbs: number;
  fat: number;
}

export interface Food extends Macros {
  id?: number | null;
  name: string;
  brand?: string | null;
  barcode?: string | null;
  basis: Basis;
  serving_g?: number | null;
  serving_label?: string | null;
  source?: string;
}

export interface Entry extends Macros {
  id: number;
  date: string;
  meal: Meal;
  food_id: number | null;
  food_name: string;
  quantity: number;
  unit: Unit;
  /** Stable id for syncing (e.g. Apple Health). */
  uid: string;
  updated_at: string;
}

export interface Day {
  date: string;
  entries: Entry[];
  totals: Macros;
  goals: Macros;
}

export interface DayTotal extends Macros {
  date: string;
  entries: number;
}

export interface Info {
  app_name: string;
  version: string;
  db_path: string;
}

export interface Lookup {
  local: Food | null;
  remote: Food | null;
  error: string | null;
}

const inTauri = '__TAURI_INTERNALS__' in window;

async function call<T>(op: string, args?: object): Promise<T> {
  if (__LOCAL_STORAGE__) return (await import('./local')).localCall<T>(op, args);
  const req = args === undefined ? { op } : { op, args };
  if (inTauri) {
    try {
      return await invoke<T>('rpc', { req });
    } catch (e) {
      throw new Error(String(e));
    }
  }
  let res: Response;
  try {
    res = await fetch('/api/rpc', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(req),
    });
  } catch {
    throw new Error('Can’t reach the server. Is it still running?');
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(data?.error ?? `Server error ${res.status}`);
  return data as T;
}

export const api = {
  info: () => call<Info>('info'),
  listFoods: (query?: string) => call<Food[]>('list_foods', { query: query || null }),
  saveFood: (food: Food) => call<Food>('save_food', { food }),
  deleteFood: (id: number) => call<null>('delete_food', { id }),
  lookupCode: (code: string) => call<Lookup>('lookup_code', { code }),
  logEntry: (a: { date: string; meal: Meal; food_id: number; quantity: number; unit: Unit }) =>
    call<Entry>('log_entry', a),
  updateEntry: (a: { id: number; meal: Meal; quantity: number; unit: Unit }) =>
    call<Entry>('update_entry', a),
  deleteEntry: (id: number) => call<null>('delete_entry', { id }),
  day: (date: string) => call<Day>('day', { date }),
  getGoals: () => call<Macros>('get_goals'),
  setGoals: (goals: Macros) => call<Macros>('set_goals', { goals }),
  history: (from: string, to: string) => call<DayTotal[]>('history', { from, to }),
};

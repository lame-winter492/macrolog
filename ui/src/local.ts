/*
 * Browser-only backend for the static build (GitHub Pages): the same operations as the Rust
 * core in crates/core (db.rs, model.rs, off.rs), with data kept in this browser's IndexedDB.
 * Keep the rules here in step with the Rust side.
 */
import type { Basis, Day, DayTotal, Entry, Food, Info, Lookup, Macros, Meal, Unit } from './api';

interface StoredFood extends Food {
  id: number;
  archived: boolean;
}

interface State {
  foods: StoredFood[];
  entries: Entry[];
  goals: Macros;
  nextFood: number;
  nextEntry: number;
}

const DEFAULT_GOALS: Macros = { kcal: 2000, protein: 120, carbs: 220, fat: 70 };
const DB_NAME = 'macrolog';
const STORE = 'kv';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

let dbP: Promise<IDBDatabase> | null = null;
let stateP: Promise<State> | null = null;

function load(): Promise<State> {
  dbP ??= openDb();
  stateP ??= dbP.then(
    (db) =>
      new Promise<State>((resolve, reject) => {
        const req = db.transaction(STORE).objectStore(STORE).get('state');
        req.onsuccess = () =>
          resolve(req.result ?? { foods: [], entries: [], goals: { ...DEFAULT_GOALS }, nextFood: 1, nextEntry: 1 });
        req.onerror = () => reject(req.error);
      }),
  );
  return stateP;
}

async function save(s: State) {
  const db = await dbP!;
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(s, 'state');
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

// ---- rules shared with crates/core/src/model.rs ----

const now = () => new Date().toISOString().slice(0, 19).replace('T', ' ');
const uid = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
const scale = (m: Macros, f: number): Macros => ({ kcal: m.kcal * f, protein: m.protein * f, carbs: m.carbs * f, fat: m.fat * f });
const macrosOf = (m: Macros): Macros => ({ kcal: m.kcal, protein: m.protein, carbs: m.carbs, fat: m.fat });

function checkDate(d: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) throw new Error(`Dates must look like 2026-12-31, got "${d}"`);
}

function validate(m: Macros) {
  for (const [name, v] of [
    ['calories', m.kcal],
    ['protein', m.protein],
    ['carbs', m.carbs],
    ['fat', m.fat],
  ] as const) {
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) throw new Error(`${name} must be a number of 0 or more`);
  }
}

const clean = (s?: string | null) => (s && s.trim() ? s.trim() : null);

function normalize(f: Food): Food {
  const name = (f.name ?? '').trim();
  if (!name) throw new Error('A food needs a name');
  const sg = f.serving_g != null && Number.isFinite(f.serving_g) && f.serving_g > 0 ? f.serving_g : null;
  const out: Food = {
    id: f.id ?? null,
    name,
    brand: clean(f.brand),
    barcode: clean(f.barcode),
    basis: (f.basis === 'serving' ? 'serving' : 'per100g') as Basis,
    serving_g: sg,
    serving_label: clean(f.serving_label),
    ...macrosOf(f),
    source: f.source || 'manual',
  };
  validate(out);
  return out;
}

function macrosFor(f: Food, quantity: number, unit: Unit): Macros {
  if (!Number.isFinite(quantity) || quantity <= 0) throw new Error('Amount must be more than 0');
  const sg = f.serving_g;
  let k: number;
  if (f.basis === 'per100g' && unit === 'g') k = quantity / 100;
  else if (f.basis === 'per100g' && unit === 'serving' && sg) k = (quantity * sg) / 100;
  else if (f.basis === 'serving' && unit === 'serving') k = quantity;
  else if (f.basis === 'serving' && unit === 'g' && sg) k = quantity / sg;
  else throw new Error(`"${f.name}" has no serving size in grams, so it can only be logged in ${f.basis === 'serving' ? 'servings' : 'grams'}`);
  return scale(macrosOf(f), k);
}

const publicFood = ({ archived: _a, ...f }: StoredFood): Food => f;

function getFood(s: State, id: number): StoredFood {
  const f = s.foods.find((x) => x.id === id);
  if (!f) throw new Error(`Food ${id} not found`);
  return f;
}

function getEntry(s: State, id: number): Entry {
  const e = s.entries.find((x) => x.id === id);
  if (!e) throw new Error(`Entry ${id} not found`);
  return e;
}

// ---- Open Food Facts (crates/core/src/off.rs) ----

const isProductBarcode = (code: string) => /^\d{8,14}$/.test(code);

function num(o: any, k: string): number | null {
  const v = o?.[k];
  if (typeof v === 'number') return v;
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
  return null;
}

async function offLookup(code: string): Promise<Food | null> {
  let res: Response;
  try {
    res = await fetch(
      `https://world.openfoodfacts.org/api/v2/product/${code}.json?fields=code,product_name,generic_name,brands,serving_size,serving_quantity,nutriments`,
    );
  } catch {
    throw new Error("Couldn't reach Open Food Facts");
  }
  if (res.status === 404) return null;
  if (!res.ok) throw new Error('Open Food Facts returned an error');
  const v = await res.json().catch(() => {
    throw new Error('Open Food Facts sent an unexpected reply');
  });
  if (v?.status !== 1) return null;
  const p = v.product ?? {};
  const n = p.nutriments ?? {};
  const text = (k: string) => (typeof p[k] === 'string' && p[k].trim() ? (p[k] as string).trim() : null);
  const kj = num(n, 'energy_100g');
  const kcal = num(n, 'energy-kcal_100g') ?? (kj != null ? kj / 4.184 : 0);
  const r1 = (x: number) => Math.round(x * 10) / 10;
  const sq = num(p, 'serving_quantity');
  return {
    id: null,
    name: text('product_name') ?? text('generic_name') ?? `Product ${code}`,
    brand: text('brands')?.split(',')[0].trim() ?? null,
    barcode: code,
    basis: 'per100g',
    serving_g: sq != null && sq > 0 ? sq : null,
    serving_label: text('serving_size'),
    kcal: Math.round(kcal),
    protein: r1(num(n, 'proteins_100g') ?? 0),
    carbs: r1(num(n, 'carbohydrates_100g') ?? 0),
    fat: r1(num(n, 'fat_100g') ?? 0),
    source: 'openfoodfacts',
  };
}

// ---- operations (crates/core/src/rpc.rs) ----

export async function localCall<T>(op: string, args: any = {}): Promise<T> {
  const s = await load();
  const out = await run(s, op, args);
  return out as T;
}

async function run(s: State, op: string, a: any): Promise<unknown> {
  switch (op) {
    case 'info':
      return { app_name: 'Macrolog', version: '0.1.0', db_path: '' } satisfies Info;

    case 'list_foods': {
      const q = String(a.query ?? '').trim();
      const ql = q.toLowerCase();
      const lastUse = new Map<number, number>();
      for (const e of s.entries) if (e.food_id != null) lastUse.set(e.food_id, Math.max(lastUse.get(e.food_id) ?? 0, e.id));
      return s.foods
        .filter((f) => !f.archived && (f.name.toLowerCase().includes(ql) || (f.brand ?? '').toLowerCase().includes(ql) || (q !== '' && f.barcode === q)))
        .sort((x, y) => (lastUse.get(y.id) ?? 0) - (lastUse.get(x.id) ?? 0) || x.name.localeCompare(y.name, undefined, { sensitivity: 'base' }))
        .map(publicFood);
    }

    case 'save_food': {
      const f = normalize(a.food);
      if (f.barcode && s.foods.some((x) => !x.archived && x.barcode === f.barcode && x.id !== f.id))
        throw new Error(`Another food already uses the code ${f.barcode}`);
      let stored: StoredFood;
      if (f.id != null) {
        const i = s.foods.findIndex((x) => x.id === f.id && !x.archived);
        if (i < 0) throw new Error(`Food ${f.id} not found`);
        stored = { ...f, id: f.id, archived: false };
        s.foods[i] = stored;
      } else {
        stored = { ...f, id: s.nextFood++, archived: false };
        s.foods.push(stored);
      }
      await save(s);
      return publicFood(stored);
    }

    case 'delete_food': {
      const f = s.foods.find((x) => x.id === a.id);
      if (f) {
        f.archived = true;
        await save(s);
      }
      return null;
    }

    case 'lookup_code': {
      const code = String(a.code ?? '').trim();
      const local = s.foods.find((f) => !f.archived && f.barcode === code);
      if (local) return { local: publicFood(local), remote: null, error: null } satisfies Lookup;
      if (!isProductBarcode(code)) return { local: null, remote: null, error: null } satisfies Lookup;
      try {
        return { local: null, remote: await offLookup(code), error: null } satisfies Lookup;
      } catch (e) {
        return { local: null, remote: null, error: e instanceof Error ? e.message : String(e) } satisfies Lookup;
      }
    }

    case 'log_entry': {
      checkDate(a.date);
      const food = getFood(s, a.food_id);
      const m = macrosFor(food, a.quantity, a.unit);
      const e: Entry = {
        id: s.nextEntry++,
        date: a.date,
        meal: a.meal as Meal,
        food_id: food.id,
        food_name: food.name,
        quantity: a.quantity,
        unit: a.unit,
        ...m,
        uid: uid(),
        updated_at: now(),
      };
      s.entries.push(e);
      await save(s);
      return e;
    }

    case 'update_entry': {
      const e = getEntry(s, a.id);
      let m: Macros;
      const food = e.food_id != null ? s.foods.find((f) => f.id === e.food_id) : undefined;
      if (food) m = macrosFor(food, a.quantity, a.unit);
      else if (a.unit === e.unit && e.quantity > 0) m = scale(macrosOf(e), a.quantity / e.quantity);
      else throw new Error("The food for this entry no longer exists, so its unit can't change");
      Object.assign(e, { meal: a.meal, quantity: a.quantity, unit: a.unit, ...m, updated_at: now() });
      await save(s);
      return e;
    }

    case 'delete_entry':
      s.entries = s.entries.filter((e) => e.id !== a.id);
      await save(s);
      return null;

    case 'day': {
      checkDate(a.date);
      const entries = s.entries.filter((e) => e.date === a.date).sort((x, y) => x.id - y.id);
      const totals = entries.reduce<Macros>((t, e) => ({ kcal: t.kcal + e.kcal, protein: t.protein + e.protein, carbs: t.carbs + e.carbs, fat: t.fat + e.fat }), {
        kcal: 0,
        protein: 0,
        carbs: 0,
        fat: 0,
      });
      return { date: a.date, entries, totals, goals: s.goals } satisfies Day;
    }

    case 'get_goals':
      return s.goals;

    case 'set_goals': {
      validate(a.goals);
      s.goals = macrosOf(a.goals);
      await save(s);
      return s.goals;
    }

    case 'history': {
      checkDate(a.from);
      checkDate(a.to);
      const by = new Map<string, DayTotal>();
      for (const e of s.entries) {
        if (e.date < a.from || e.date > a.to) continue;
        const t = by.get(e.date) ?? { date: e.date, entries: 0, kcal: 0, protein: 0, carbs: 0, fat: 0 };
        t.entries++;
        t.kcal += e.kcal;
        t.protein += e.protein;
        t.carbs += e.carbs;
        t.fat += e.fat;
        by.set(e.date, t);
      }
      return [...by.values()].sort((x, y) => x.date.localeCompare(y.date));
    }

    default:
      throw new Error(`Bad request: unknown op ${op}`);
  }
}

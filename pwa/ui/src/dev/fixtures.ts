// A pretend engine for `npm run dev` with ?mock=<name>: enough to draw and click through every
// screen without a server. Never part of a build. Its arithmetic is rough on purpose; the real
// rules live in crates/domain.
import {
  setTransport,
  type Amount, type CheckinStatus, type CodeResult, type Day, type DayMark, type DayRow, type DayTarget, type Entry, type ErrorCode,
  type EnergyShare, type Exercise, type ExerciseDraft, type Food, type FoodCheck, type FoodDraft, type Info, type Lang, type LogItem,
  type Measurement, type MealSlot, type NutrientKey, type Nutrients, type NutrientsInput, type ParsedItem, type PeriodSummary, type PlanCalc,
  type PlanState, type Profile, type QuickValues, type Recipe, type RecipeDraft, type RecipePreview, type SavedMeal, type Settings,
  type TargetDraft, type Totals, type Transport, type Unit, type Warning, type WeightPoint,
} from '../api';
import { addDays, daysBetween, startOfWeek } from '../dates';

const KEYS: NutrientKey[] = [
  'kcal', 'kj', 'protein_g', 'carbs_g', 'sugars_g', 'added_sugars_g', 'fat_g', 'saturated_g', 'fibre_g', 'polyols_g', 'erythritol_g',
  'alcohol_g', 'organic_acids_g', 'sodium_mg', 'salt_g', 'vitamin_a_ug_rae', 'vitamin_c_mg', 'vitamin_d_ug', 'vitamin_e_mg',
  'vitamin_b12_ug', 'niacin_mg_ne', 'folate_ug_dfe', 'calcium_mg', 'iron_mg', 'magnesium_mg', 'potassium_mg', 'zinc_mg', 'iodine_ug',
];
const PER_G = { protein: 4, carbs: 4, fat: 9 };
const full = (n: NutrientsInput): Nutrients =>
  Object.fromEntries(KEYS.map((k) => [k, n[k] ?? (k === 'kcal' ? 0 : null)])) as unknown as Nutrients;
const times = (n: Nutrients, f: number): Nutrients =>
  Object.fromEntries(KEYS.map((k) => [k, n[k] === null ? null : (n[k] as number) * f])) as unknown as Nutrients;
const plus = (list: Nutrients[]): Nutrients =>
  Object.fromEntries(
    KEYS.map((k) => [k, list.some((n) => n[k] === null) ? null : list.reduce((s, n) => s + (n[k] as number), 0)]),
  ) as unknown as Nutrients;

function shareOf(n: Nutrients): EnergyShare {
  const zero = { protein: 0, carbs: 0, fat: 0, other: 0, unknown: 0 };
  if (!(n.kcal > 0)) return zero;
  const p = (n.protein_g ?? 0) * PER_G.protein;
  const c = (n.carbs_g ?? 0) * PER_G.carbs;
  const f = (n.fat_g ?? 0) * PER_G.fat;
  const missing = n.protein_g === null || n.carbs_g === null || n.fat_g === null;
  const rest = Math.max(0, n.kcal - p - c - f);
  const all = p + c + f + rest;
  return { protein: p / all, carbs: c / all, fat: f / all, other: missing ? 0 : rest / all, unknown: missing ? rest / all : 0 };
}
const totals = (list: Nutrients[]): Totals =>
  Object.fromEntries(
    KEYS.map((k) => {
      const has = list.filter((n) => n[k] !== null);
      return [k, { value: list.length && !has.length ? null : has.reduce((s, n) => s + (n[k] as number), 0), known: has.length, of: list.length }];
    }),
  ) as Totals;

const fail = (code: ErrorCode, details: object = {}): never => {
  throw { code, message: `Fixture: ${code}`, details };
};

// ---- foods ----
interface Row extends Partial<Omit<Food, 'nutrients'>> {
  names: [string, string];
  n: NutrientsInput;
  grams?: number;
}
const label = (kcal: number, f: number | null, sat: number | null, c: number | null, su: number | null, fi: number | null, p: number | null, salt: number | null): NutrientsInput => ({
  kcal, fat_g: f, saturated_g: sat, carbs_g: c, sugars_g: su, fibre_g: fi, protein_g: p, salt_g: salt,
});
const OWN: Row[] = [
  { names: ['Haferflocken', 'Rolled oats'], brand: 'Kölln', n: label(372, 7, 1.3, 58.7, 0.7, 10, 13.5, 0.02), grams: 60, verified: true, favourite: true },
  { names: ['Vollmilch 3,5 %', 'Whole milk 3.5%'], brand: 'Weihenstephan', n: label(65, 3.6, 2.4, 4.8, 4.8, 0, 3.4, 0.11), measure: 'ml', density_g_per_ml: 1.03, grams: 200 },
  { names: ['Banane', 'Banana'], n: label(93, 0.2, 0.1, 20, 17.3, 2, 1.1, 0), portions: [{ id: 1, label: 'mittel', size: 118 }], grams: 118 },
  { names: ['Skyr natur', 'Skyr, plain'], brand: 'Arla', code: '05711953068881', n: label(63, 0.2, 0.1, 4, 4, 0, 11, 0.1), grams: 250, verified: true, favourite: true, source: 'openfoodfacts' },
  { names: ['Blaubeeren', 'Blueberries'], n: label(42, 0.6, null, 7.4, 7.4, 4.9, 0.6, 0), grams: 80 },
  { names: ['Chili sin Carne', 'Chili sin carne'], kind: 'recipe', source: 'recipe', n: label(98, 2.6, 0.4, 10.9, 3.2, 4.3, 5.6, 0.7), serving_size: 400, grams: 400 },
  { names: ['Olivenöl nativ extra', 'Extra virgin olive oil'], brand: 'Jordan', n: label(822, 91.3, 13, 0, 0, 0, 0, 0), measure: 'ml', density_g_per_ml: 0.92, grams: 10 },
  { names: ['Espresso', 'Espresso'], n: label(8, 0.2, null, 1, 0, 0, 0.1, 0.01), measure: 'ml', grams: 60 },
  { names: ['Pfannkuchen/Eierkuchen, gebraten, gefüllt mit gedünsteten Pilzen und saurer Sahne', 'Pancakes, fried, filled with steamed mushrooms and sour cream'], n: label(168, 9.4, 4.1, 14.2, 2.6, 1.4, 6.1, 0.6), grams: 280, source: 'bls', ref: 'bls:X100000' },
  { names: ['Vollkornbrot', 'Wholegrain bread'], brand: 'Lieken Urkorn', n: label(213, 1.4, 0.3, 38, 3.2, 8.9, 7, 1.1), serving_size: 50, serving_label: 'Scheibe', grams: 50 },
  { names: ['Gouda jung', 'Young gouda'], n: label(356, 29, 18, 0, 0, 0, 24, 1.8), grams: 30 },
  { names: ['Hähnchenbrust', 'Chicken breast'], prep: 'raw', n: label(107, 1.2, 0.4, 0, 0, 0, 24, 0.15), grams: 180 },
  { names: ['Basmatireis', 'Basmati rice'], brand: 'Reishunger', prep: 'raw', n: label(351, 0.9, 0.3, 77, 0.3, 1.3, 8.4, 0.01), grams: 75 },
  { names: ['Proteinriegel Salted Caramel', 'Protein bar salted caramel'], brand: 'ESN', n: { ...label(363, 12, 5.8, 22, 2.4, 9, 36, 0.8), polyols_g: 17 }, basis: 'per100', serving_size: 45, serving_label: 'Riegel', grams: 45 },
  { names: ['Wassermelone', 'Watermelon'], n: label(38, 0.2, null, 8.3, 8.3, 0.2, 0.6, 0), grams: 300 },
  { names: ['Hafer-Cookie', 'Oat cookie'], brand: 'Bakery', n: label(456, 20, 9, 60, 32, 4, 6.2, 0.6), basis: 'serving', serving_size: null, serving_label: 'Cookie', grams: 1 },
];
const TABLE: (Row & { words?: string })[] = [
  { names: ['Skyr', 'Skyr'], n: label(62, 0.2, 0.1, 3.9, 3.9, 0, 10.6, 0.12), ref: 'bls:M1' },
  { names: ['Broccoli roh', 'Broccoli, raw'], words: 'brokkoli', n: label(35, 0.2, 0, 2.5, 2.5, 3, 3.8, 0.06), ref: 'bls:G1' },
  { names: ['Broccoli gegart (Abtropfgewicht)', 'Broccoli, cooked, drained'], words: 'brokkoli', n: label(27, 0.2, 0, 1.6, 1.6, 2.7, 3.2, 0.04), ref: 'bls:G2' },
  { names: ['Apfel roh', 'Apple, raw'], words: 'äpfel', n: label(56, 0, 0, 12.7, 11.9, 2, 0.3, 0), ref: 'bls:F110100', portions: [{ id: 1, label: 'mittel', size: 200 }, { id: 2, label: 'klein', size: 165 }], portions_source: 'usda' },
  { names: ['Kartoffel geschält, gebraten ohne Fett (Pfanne)', 'Potato, peeled, fried without fat (pan)'], n: label(102, 0.1, 0, 20.4, 0.8, 1.7, 2.7, 0), ref: 'bls:K1' },
  { names: ['Olivenöl', 'Olive oil'], n: label(884, 100, 14, 0, 0, 0, 0, 0), ref: 'bls:Q1', density_g_per_ml: 0.91, portions_source: 'usda' },
  { names: ['Hühnerei roh', 'Chicken egg, raw'], words: 'ei eier egg eggs', n: label(137, 9.3, 2.7, 1.5, 0.3, 0, 11.9, 0.36), ref: 'bls:E1', portions: [{ id: 1, label: 'Stück', size: 50 }], portions_source: 'usda' },
  { names: ['Tempeh', 'Tempeh'], n: label(192, 10.8, 2.5, 7.6, null, null, 20.3, 0.02), ref: 'usda:174272', carb_basis: 'us', name_lang: 'en' },
  { names: ['Tofu fest', 'Tofu, firm'], words: 'tofu', n: label(133, 8, 1.2, 1.6, 0.6, 1, 13.4, 0.02), ref: 'bls:H1' },
  ...Array.from({ length: 14 }, (_, i): Row => ({ names: [`Apfelkuchen Sorte ${i + 1}`, `Apple cake no. ${i + 1}`], n: label(230 + i, 9, 4, 33, 18, 2, 3, 0.2), ref: `bls:D${i}` })),
];
let foods: (Food & { names: [string, string] })[] = [];
let lang: Lang = 'de';
const li = () => (lang === 'de' ? 0 : 1);

const perBasis = (f: Food, a: Amount): number => {
  const portion = f.portions.find((p) => p.id === a.portion_id);
  const ml: Partial<Record<Unit, number>> = { ml: 1, l: 1000, tsp: 5, tbsp: 15, cup: 250, fl_oz: 30 };
  const g: Partial<Record<Unit, number>> = { g: 1, kg: 1000, oz: 28.35, lb: 453.6 };
  if (a.unit === 'serving') return f.basis === 'serving' ? a.quantity : ((f.serving_size ?? 100) * a.quantity) / 100;
  let size: number;
  if (a.unit === 'portion') size = (portion?.size ?? 100) * a.quantity;
  else {
    const isMl = ml[a.unit] !== undefined;
    size = a.quantity * (ml[a.unit] ?? g[a.unit] ?? 1);
    if (isMl !== (f.measure === 'ml')) {
      if (!f.density_g_per_ml) return fail('unit_not_convertible');
      size = isMl ? size * f.density_g_per_ml : size / f.density_g_per_ml;
    }
  }
  return f.basis === 'serving' ? size / (f.serving_size ?? 100) : size / 100;
};
const labelOf = (f: Food, a: Amount) => (a.unit === 'portion' ? (f.portions.find((p) => p.id === a.portion_id)?.label ?? null) : a.unit === 'serving' ? f.serving_label : null);

function food(r: Row, id: number, saved: boolean): Food & { names: [string, string] } {
  const nutrients = full(r.n);
  nutrients.sodium_mg = nutrients.salt_g === null ? null : nutrients.salt_g * 400;
  const { names, n: _n, grams: gramsUsed, ...over } = r;
  const measure = r.measure ?? 'g';
  const units: Unit[] = r.basis === 'serving' && !r.serving_size ? ['serving'] : [
    ...(r.portions?.length ? (['portion'] as Unit[]) : []),
    ...(r.serving_size ? (['serving'] as Unit[]) : []),
    ...(measure === 'ml' || r.density_g_per_ml ? (['ml', 'l', 'tsp', 'tbsp', 'cup'] as Unit[]) : []),
    ...(measure === 'g' || r.density_g_per_ml ? (['g', 'kg', 'oz', 'lb'] as Unit[]) : []),
  ];
  const f = {
    id, uid: saved ? `u${id}` : '', saved, ref: null, alt_name: null, name_lang: null, portions_source: null, kind: 'food', name: names[0],
    brand: null, code: null, source: r.ref ? (r.ref.startsWith('bls') ? 'bls' : 'usda') : 'manual', verified: false, prep: null, basis: 'per100', measure,
    serving_size: null, serving_label: null, density_g_per_ml: null, portions: [], carb_basis: 'eu', favourite: false, archived: false, version: 1,
    accepted_warnings: [], updated_at: '2026-12-01T10:00:00Z', ...over, names, nutrients, share: shareOf(nutrients), units,
  } as unknown as Food & { names: [string, string] };
  const amount: Amount =
    r.portions?.length ? { quantity: 1, unit: 'portion', portion_id: r.portions[0].id }
    : units[0] === 'serving' ? { quantity: 1, unit: 'serving', portion_id: null }
    : { quantity: gramsUsed ?? 100, unit: measure, portion_id: null };
  f.suggested = { amount, amount_label: labelOf(f, amount), nutrients: times(nutrients, perBasis(f, amount)) };
  return f;
}
/** The food as the engine would answer it now: names follow the language. */
const out = (f: Food & { names: [string, string] }): Food => {
  const { names, ...rest } = f;
  const usda = f.ref?.startsWith('usda');
  return { ...rest, name: names[li()], alt_name: f.ref && !usda ? names[1 - li()] : null, name_lang: usda && lang === 'de' ? 'en' : null };
};
const find = (id: number) => foods.find((f) => f.id === id) ?? fail('not_found');
/** First use of a table food makes it one's own. */
const own = (id: number) => {
  const f = find(id);
  if (!f.saved) {
    f.saved = true;
    f.uid = `u${f.id}`;
    f.id = 500 + foods.indexOf(f);
  }
  return f;
};

// ---- the rest of the state ----
let today = '2026-12-18';
let slots: MealSlot[] = [];
let entries: Entry[] = [];
const deleted = new Map<number, Entry>();
let marks = new Map<string, DayMark>();
let weights: WeightPoint[] = [];
let measures: Measurement[] = [];
let exercises: Exercise[] = [];
let water: { id: number; ml: number; at: string; date: string }[] = [];
let meals: { id: number; name: string; items: { food_id: number; amount: Amount }[] }[] = [];
let recipes = new Map<number, RecipeDraft & { stale?: boolean }>();
let settings: Settings;
let info: Info;
let target: TargetDraft | null = null;
let profile: Profile | null = null;
let checkin: CheckinStatus = { state: 'no_plan' };
let dismissed = new Set<string>();
let mode = 'normal';
let next = 1000;

const entry = (date: string, meal_id: number, f: Food, a: Amount): Entry => {
  const nutrients = times(f.nutrients, perBasis(f, a));
  return {
    id: ++next, uid: `e${next}`, date, meal_id, logged_at: `${date}T08:00:00Z`, kind: f.kind, food_id: f.id, name: out(foods.find((x) => x.id === f.id)!).name,
    unnamed: false, brand: f.brand, amount: a, amount_label: labelOf(f, a), nutrients, share: shareOf(nutrients), food_changed: false, updated_at: `${date}T08:00:00Z`,
  };
};
const quick = (date: string, meal_id: number, q: QuickValues): Entry => {
  const nutrients = full(q);
  return {
    id: ++next, uid: `e${next}`, date, meal_id, logged_at: `${date}T12:00:00Z`, kind: 'quick', food_id: null, name: q.name ?? '', unnamed: !q.name, brand: null,
    amount: null, amount_label: null, nutrients, share: shareOf(nutrients), food_changed: false, updated_at: `${date}T12:00:00Z`,
  };
};
const g = (quantity: number, unit: Unit = 'g'): Amount => ({ quantity, unit, portion_id: null });

function seed(name: string) {
  mode = name;
  foods = [...OWN.map((r, i) => food(r, i + 1, true)), ...TABLE.map((r, i) => food(r, -(i + 1), false))];
  slots = ([['breakfast', 300, 630], ['lunch', 660, 870], ['dinner', 1050, 1290], ['snacks', null, null]] as const).map(([key, from_min, to_min], i) => ({
    id: i + 1, name: key, key, from_min, to_min,
  }));
  settings = {
    region: 'DE', energy_unit: 'kcal', weight_unit: 'kg', height_unit: 'cm', household: 'metric', day_start_min: 0, week_start: 'monday',
    hide_calories: name === 'hidden', hide_macros: name === 'hidden', hide_weight: name === 'hidden', weigh_in_prompt: true, online_lookup: name === 'lookupoff' ? null : true,
    exercise_share_pct: 50, water_enabled: true, water_goal_ml: 2000, consent_at: '2026-11-01T09:00:00Z',
  };
  info = {
    app_name: 'Macrolog', version: '0.5.0', schema_version: 5, storage: 'file', db_path: 'C:\\Users\\you\\AppData\\Roaming\\Macrolog\\macrolog.db',
    needs_onboarding: name === 'fresh', needs_consent: name === 'upgrade', backups: [{ name: 'macrolog-v4.db', created_at: '2026-12-18T08:12:00Z', bytes: 1_204_224 }],
  };
  target = { kcal: 1980, protein_g: 112, carbs_g: 228, fat_g: 66, weekday_shift_kcal: [0, 0, 0, 0, 0, 0, 0] };
  profile = {
    sex_for_calc: 'female', birth_year: 1991, birth_month: 5, height_cm: 165, body_fat_pct: null, job: 'seated', active_leisure: true, sport_days: 2, pregnancy: 'none',
    goal: 'lose', rate_kg_per_week: 0.25, goal_weight_kg: 66, protein_g_per_kg: 1.6, fat_pct: 30, exercise_model: 'static',
  };
  const [oats, milk, banana, skyr, berries, chili, oil, espresso, pancake, bread, gouda, chicken, rice, bar, melon, cookie] = foods;
  const breakfast = (d: string) => [entry(d, 1, oats, g(60)), entry(d, 1, milk, g(200, 'ml')), entry(d, 1, espresso, g(60, 'ml'))];
  // Two months of days, uneven like real ones, the same on every load.
  let r = 7;
  const random = () => (r = (r * 16807) % 2147483647) / 2147483647;
  for (let back = 75; back >= 1; back--) {
    const d = addDays(today, -back);
    if (random() < 0.08) continue;
    const list = [...breakfast(d)];
    if (random() > 0.5) list.push(entry(d, 1, banana, { quantity: 1, unit: 'portion', portion_id: 1 }));
    if (random() > 0.12) list.push(random() > 0.5 ? entry(d, 2, chili, g(350 + Math.round(random() * 10) * 10)) : entry(d, 2, pancake, g(280)));
    if (random() > 0.1) list.push(entry(d, 3, chicken, g(150 + Math.round(random() * 8) * 10)), entry(d, 3, rice, g(60 + Math.round(random() * 6) * 10)), entry(d, 3, oil, g(10, 'ml')));
    if (random() > 0.35) list.push(entry(d, 4, skyr, g(250)), entry(d, 4, berries, g(80)));
    if (random() > 0.5) list.push(random() > 0.5 ? entry(d, 4, bar, g(1, 'serving')) : quick(d, 4, { name: null, kcal: 320, protein_g: null, carbs_g: null, fat_g: null }));
    if (random() > 0.6) list.push(entry(d, 4, cookie, g(1, 'serving')));
    entries.push(...list);
  }
  const T = today;
  const now: Record<string, Entry[]> = {
    many: [
      ...breakfast(T), entry(T, 1, banana, { quantity: 1, unit: 'portion', portion_id: 1 }), entry(T, 2, chili, g(400)), entry(T, 2, bread, g(1, 'serving')),
      entry(T, 2, espresso, g(40, 'ml')), entry(T, 3, pancake, g(150)), entry(T, 3, melon, g(300)), entry(T, 4, skyr, g(250)), entry(T, 4, berries, g(80)), entry(T, 4, gouda, g(30)),
    ],
    big: [quick(T, 3, { name: 'Pizzaabend', kcal: 1500, protein_g: 58, carbs_g: 168, fat_g: 64 })],
    nomacros: [1, 2, 3].map((m, i) => quick(T, m, { name: i ? null : 'Kantine', kcal: 420 + i * 140, protein_g: null, carbs_g: null, fat_g: null })),
    over: [...breakfast(T), entry(T, 2, pancake, g(420)), entry(T, 3, chicken, g(220)), entry(T, 3, rice, g(120)), entry(T, 3, oil, g(20, 'ml')), entry(T, 4, cookie, g(1, 'serving')), entry(T, 4, skyr, g(250))],
    empty: [], notarget: [...breakfast(T), entry(T, 2, chili, g(400))], fresh: [],
  };
  entries = [...entries, ...(now[name] ?? [
    ...breakfast(T), entry(T, 1, banana, { quantity: 1, unit: 'portion', portion_id: 1 }), entry(T, 2, chili, g(400)), entry(T, 2, bread, g(1, 'serving')),
    entry(T, 4, skyr, g(250)), entry(T, 4, berries, g(80)), quick(T, 4, { name: null, kcal: 180, protein_g: null, carbs_g: null, fat_g: null }),
  ])];
  if (name === 'changed') entries[entries.length - 2].food_changed = true;
  let trend = 74.2;
  for (let back = 88; back >= 0; back -= 1 + Math.floor(random() * 3)) {
    const kg = Math.round((74.2 - (88 - back) * 0.034 + (random() - 0.5) * 1.1) * 10) / 10;
    trend += (kg - trend) * 0.14;
    if (back > 0) weights.push({ id: ++next, date: addDays(T, -back), kg, trend_kg: trend, source: 'manual' });
  }
  measures = [['waist', 82, 60], ['waist', 79.5, 3], ['hips', 101, 60], ['hips', 100, 3]].map(([kind, cm, back]) => ({ id: ++next, kind, cm, date: addDays(T, -(back as number)) })) as Measurement[];
  exercises = [{ id: ++next, date: T, activity_code: '12020', name: 'Jogging', met: 7.5, duration_min: 30, net_kcal: 229, credit_kcal: 0 }];
  meals = [{ id: ++next, name: lang === 'de' ? 'Porridge' : 'Porridge', items: [{ food_id: 1, amount: g(60) }, { food_id: 2, amount: g(200, 'ml') }, { food_id: 5, amount: g(80) }] }];
  recipes.set(6, { food_id: 6, name: 'Chili sin Carne', ingredients: [{ food_id: 13, amount: g(200) }, { food_id: 7, amount: g(30, 'ml') }, { food_id: 12, amount: g(400) }], cooked_weight_g: 1600, servings: 4, stale: true });
  checkin = { state: 'due', proposal: {
    id: 0, date: T, window_from: addDays(T, -21), window_to: addDays(T, -1), counted_days: 18, weigh_ins: 13, avg_intake_kcal: 1872, weight_change_kg: -0.7,
    measured_tdee_kcal: 2128, previous_tdee_kcal: 2093, tdee_kcal: 2104, previous_target_kcal: 1980, target: { ...target, kcal: 1920, carbs_g: 213 },
    capped: false, held: false, warnings: [], decision: null,
  } };
  if (name === 'collecting') checkin = { state: 'collecting', logged_days_needed: 5, weigh_ins_needed: 2, span_days_needed: 0, partial_dates: [addDays(T, -2), addDays(T, -5)] };
  if (name === 'implausible') checkin = { state: 'implausible', measured_kcal: 900, partial_dates: [addDays(T, -2)] };
  if (name === 'waiting') checkin = { state: 'waiting', next: addDays(T, 5), last: null };
  if (name === 'notarget' || name === 'fresh' || name === 'upgrade') { target = null; profile = null; checkin = { state: 'no_plan' }; }
  if (name === 'fresh') { entries = []; weights = []; measures = []; exercises = []; meals = []; foods = foods.filter((f) => !f.saved); settings.consent_at = null; }
  if (name === 'empty' || name === 'over') exercises = [];
  if (name === 'lowpal') exercises[0].credit_kcal = 115;
  if (name === 'upgrade') settings.consent_at = null;
}

const sum = (list: Entry[]) => list.reduce((s, e) => s + e.nutrients.kcal, 0);
function dayTarget(date: string, list: Entry[]): DayTarget | null {
  if (!target) return null;
  const shift = target.weekday_shift_kcal[(new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7];
  const credit = exercises.filter((e) => e.date === date).reduce((s, e) => s + e.credit_kcal, 0);
  const goal = target.kcal + shift + credit;
  const left = goal - sum(list);
  return {
    target_id: 1, kcal: target.kcal + shift, protein_g: target.protein_g, carbs_g: target.carbs_g, fat_g: target.fat_g, exercise_credit_kcal: credit,
    remaining_kcal: left, position: Math.abs(left) <= goal * 0.05 ? 'around' : left > 0 ? 'below' : 'above',
  };
}
function counts(date: string, list: Entry[]): { counted: boolean; not_counted_reason: Day['not_counted_reason'] } {
  const mark = marks.get(date) ?? 'auto';
  const why =
    date > today ? 'future' : !list.length ? 'empty' : mark === 'incomplete' ? 'incomplete' : mark === 'complete' ? null : date === today ? 'today'
    : sum(list) < 1000 ? 'looks_partial' : null;
  return { counted: why === null, not_counted_reason: why };
}
const on = (date: string) => entries.filter((e) => e.date === date).sort((a, b) => a.meal_id - b.meal_id || a.id - b.id);
function day(date: string): Day {
  const list = on(date);
  return {
    date, is_today: date === today,
    meals: slots.map((slot) => {
      const mine = list.filter((e) => e.meal_id === slot.id);
      return { slot, entries: mine, totals: totals(mine.map((e) => e.nutrients)) };
    }),
    totals: totals(list.map((e) => e.nutrients)), target: dayTarget(date, list), mark: marks.get(date) ?? 'auto', ...counts(date, list),
    exercises: exercises.filter((e) => e.date === date), exercise_model: target ? (mode === 'lowpal' ? 'low_pal' : 'static') : null,
    water_ml: water.filter((w) => w.date === date).reduce((s, w) => s + w.ml, 0), water: water.filter((w) => w.date === date),
    weight: weights.find((w) => w.date === date) ?? null, suggested_meal_id: mode === 'empty' ? 1 : 3,
  };
}
const eachDay = (from: string, to: string) => Array.from({ length: daysBetween(from, to) + 1 }, (_, i) => addDays(from, i));
const row = (date: string): DayRow => {
  const list = on(date);
  const t = totals(list.map((e) => e.nutrients));
  const goal = dayTarget(date, list);
  return {
    date, entries: list.length, mark: marks.get(date) ?? 'auto', ...counts(date, list), kcal: list.length ? t.kcal.value : null,
    protein_g: list.length ? t.protein_g.value : null, carbs_g: list.length ? t.carbs_g.value : null, fat_g: list.length ? t.fat_g.value : null,
    target_kcal: goal && daysBetween(date, today) < 60 ? goal.kcal + goal.exercise_credit_kcal : null,
    bands: list.map((e) => ({ kcal: e.nutrients.kcal, share: e.share, meal_id: e.meal_id })),
  };
};
function summary(from: string, to: string): PeriodSummary {
  const rows = eachDay(from, to).map(row);
  const c = rows.filter((x) => x.counted);
  const avg = (k: 'kcal' | 'protein_g' | 'carbs_g' | 'fat_g') => c.reduce((s, x) => s + (x[k] ?? 0), 0) / c.length;
  const bands = c.flatMap((x) => x.bands);
  const all = bands.reduce((s, b) => s + b.kcal, 0);
  const share = (k: keyof EnergyShare) => bands.reduce((s, b) => s + b.kcal * b.share[k], 0) / all;
  return {
    from, to, days: rows.length, logged_days: rows.filter((x) => x.entries).length, counted_days: c.length,
    avg: c.length ? { kcal: avg('kcal'), protein_g: avg('protein_g'), carbs_g: avg('carbs_g'), fat_g: avg('fat_g') } : null,
    share: c.length ? { protein: share('protein'), carbs: share('carbs'), fat: share('fat'), other: share('other'), unknown: share('unknown') } : null,
    avg_target_kcal: c.length && target ? target.kcal : null, partial_dates: rows.filter((x) => x.not_counted_reason === 'looks_partial').map((x) => x.date),
  };
}

function check(d: FoodDraft): FoodCheck {
  const n = full(d.nutrients);
  const w: Warning[] = [];
  if (d.nutrients.kcal == null && d.nutrients.kj == null) w.push({ code: 'kcal_missing', severity: 'block', params: {} });
  if (n.sugars_g !== null && n.carbs_g !== null && n.sugars_g > n.carbs_g) w.push({ code: 'sugars_over_carbs', severity: 'block', params: { part_g: n.sugars_g, whole_g: n.carbs_g } });
  if (n.saturated_g !== null && n.fat_g !== null && n.saturated_g > n.fat_g) w.push({ code: 'saturates_over_fat', severity: 'block', params: { part_g: n.saturated_g, whole_g: n.fat_g } });
  let energy: FoodCheck['energy'] = null;
  if (n.protein_g !== null && n.carbs_g !== null && n.fat_g !== null) {
    const kcal = n.protein_g * PER_G.protein + n.carbs_g * PER_G.carbs + n.fat_g * PER_G.fat + (n.fibre_g ?? 0) * 2;
    const dev = n.kcal ? (Math.abs(kcal - n.kcal) / n.kcal) * 100 : 0;
    energy = { declared_kcal: n.kcal, computed_kcal: kcal, computed_kj: 0, deviation_pct: dev };
    if (d.nutrients.kcal != null && dev > 20 && Math.abs(kcal - n.kcal) > 20) w.push({ code: 'energy_mismatch', severity: 'confirm', params: { declared_kcal: n.kcal, computed_kcal: kcal, deviation_pct: dev } });
  }
  return { warnings: w, energy, net_carbs_g: n.carbs_g, share: n.kcal > 0 ? shareOf(n) : null };
}
const confirmOr = (w: Warning[], confirm: string[]) => {
  const block = w.filter((x) => x.severity === 'block');
  if (block.length) fail('blocked', { warnings: block });
  const ask = w.filter((x) => x.severity === 'confirm' && !confirm.includes(x.code));
  if (ask.length) fail('needs_confirmation', { warnings: ask });
};

function recipePreview(d: RecipeDraft): RecipePreview {
  const ingredients = d.ingredients.map((i) => {
    const f = find(i.food_id);
    const nutrients = times(f.nutrients, perBasis(f, i.amount));
    return { food_id: i.food_id, name: out(f).name, amount: i.amount, amount_label: labelOf(f, i.amount), nutrients, share: shareOf(nutrients), archived: f.archived };
  });
  const total = plus(ingredients.map((i) => i.nutrients));
  const raw = d.ingredients.reduce((s, i) => s + (i.amount.unit === 'serving' ? 45 : i.amount.quantity), 0);
  const missing: RecipePreview['missing'] = {};
  for (const k of KEYS) if (total[k] === null) missing[k] = ingredients.filter((i) => i.nutrients[k] === null).map((i) => i.name);
  return {
    ingredients, total, per_serving: times(total, 1 / Math.max(0.1, d.servings)), per_100g: d.cooked_weight_g ? times(total, 100 / d.cooked_weight_g) : null,
    raw_weight_g: raw, yield_factor: d.cooked_weight_g && raw ? d.cooked_weight_g / raw : null, missing,
  };
}
const recipe = (id: number): Recipe => {
  const d = recipes.get(id) ?? fail('not_found');
  return { ...recipePreview(d), food: out(find(id)), cooked_weight_g: d.cooked_weight_g, servings: d.servings, stale: d.stale ?? false };
};
const savedMeal = (m: (typeof meals)[number]): SavedMeal => {
  const items = m.items.map((i) => {
    const f = find(i.food_id);
    const nutrients = times(f.nutrients, perBasis(f, i.amount));
    return { ...i, name: out(f).name, amount_label: labelOf(f, i.amount), nutrients, share: shareOf(nutrients) };
  });
  const all = plus(items.map((i) => i.nutrients));
  return { id: m.id, name: m.name, items, kcal: all.kcal, share: shareOf(all) };
};

function calc(p: Profile, kg: number): PlanCalc {
  const age = 2026 - p.birth_year;
  const resting = 10 * kg + 6.25 * p.height_cm - 5 * age + (p.sex_for_calc === 'female' ? -161 : p.sex_for_calc === 'male' ? 5 : -78);
  const pal = { immobile: 1.2, seated: 1.45, seated_moving: 1.65, on_feet: 1.85, physical: 2.2 }[p.job] + (p.active_leisure ? 0.05 : 0) + p.sport_days * 0.03;
  const tdee = resting * pal;
  const sign = p.goal === 'lose' ? -1 : p.goal === 'gain' ? 1 : 0;
  const adjustment = sign * p.rate_kg_per_week * 1100;
  const kcal = Math.round((tdee + adjustment) / 10) * 10;
  const protein = p.protein_g_per_kg * kg;
  const fat = (kcal * p.fat_pct) / 100 / PER_G.fat;
  const pct = { protein: Math.round((protein * PER_G.protein * 100) / kcal), fat: Math.round(p.fat_pct), carbs: 0 };
  pct.carbs = 100 - pct.protein - pct.fat;
  const bmi = kg / (p.height_cm / 100) ** 2;
  const no = age < 18 ? 'under_18' : p.pregnancy !== 'none' ? 'pregnancy' : bmi < 20 ? 'bmi' : null;
  const warnings: Warning[] = [];
  if (kcal < 800) warnings.push({ code: 'below_800', severity: 'block', params: { kcal, floor_kcal: 1200 } });
  else if (kcal < 1200) warnings.push({ code: 'below_floor', severity: 'confirm', params: { kcal, floor_kcal: 1200 } });
  if (p.goal === 'lose' && -adjustment > 700) warnings.push({ code: 'large_deficit', severity: 'info', params: { deficit_kcal: -adjustment } });
  return {
    weight_kg: kg, age_years: age, bmi, resting_kcal: resting, resting_formula: 'mifflin', pal, tdee_kcal: tdee, tdee_source: 'formula', adjustment_kcal: adjustment,
    raw_target_kcal: tdee + adjustment, target_kcal: kcal, protein_g: protein, fat_g: fat, carbs_g: (kcal * pct.carbs) / 100 / PER_G.carbs, split_pct: pct,
    protein_weight_kg: kg, protein_weight_source: 'current',
    allowed: [...(no ? [] : [{ goal: 'lose' as const, rates: [0.25, 0.5, 0.75, 1].filter((x) => x <= kg / 100 + 0.05) }]), { goal: 'maintain', rates: [0] }, { goal: 'gain', rates: [0.125, 0.25, 0.5] }],
    no_deficit_reason: no, warnings,
  };
}
const pctOf = (d: TargetDraft) => {
  const protein = Math.round((d.protein_g * PER_G.protein * 100) / d.kcal);
  const fat = Math.round((d.fat_g * PER_G.fat * 100) / d.kcal);
  return { protein, fat, carbs: 100 - protein - fat };
};
const trendNow = () => weights[weights.length - 1]?.trend_kg ?? null;
const plan = (): PlanState => ({
  profile, weight_kg: trendNow(), calc: profile && trendNow() ? calc(profile, trendNow()!) : null,
  target: target && { ...target, id: 1, valid_from: addDays(today, -24), origin: 'plan', exercise_model: 'static', split_pct: pctOf(target) },
  history: target ? [24, 52, 80].map((b, i) => ({ ...target!, kcal: target!.kcal + i * 40, id: i + 1, valid_from: addDays(today, -b), origin: (['plan', 'checkin', 'migrated'] as const)[i], exercise_model: 'static', split_pct: pctOf(target!) })) : [],
  checkin,
  checkins: target ? [14, 35].map((b, i) => ({
    id: i + 1, date: addDays(today, -b), window_from: addDays(today, -b - 21), window_to: addDays(today, -b - 1), counted_days: 19, weigh_ins: 11, avg_intake_kcal: 1890, weight_change_kg: -0.6,
    measured_tdee_kcal: 2110 + i * 24, previous_tdee_kcal: 2080, tdee_kcal: 2093 + i * 9, previous_target_kcal: 2000, target: target!, capped: false, held: false, warnings: [], decision: i ? 'kept' : 'accepted',
  })) : [],
});

const fold = (s: string) => s.toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss');
const matches = (f: Food & { names: [string, string] }, q: string) => {
  const extra = TABLE.find((x) => x.ref === f.ref && f.ref)?.words ?? '';
  return fold(q).split(/\s+/).filter(Boolean).every((w) => fold(`${f.names.join(' ')} ${f.brand ?? ''} ${extra}`).includes(w));
};

const ops: Record<string, (a: any) => unknown> = {
  info: () => info,
  get_settings: () => settings,
  set_settings: (a) => (settings = { ...settings, ...a.changes }),
  give_consent: () => {
    info = { ...info, needs_onboarding: false, needs_consent: false };
    return (settings = { ...settings, consent_at: '2026-12-18T09:00:00Z' });
  },
  notices: () =>
    [
      mode === 'care' && { kind: 'care', reason: 'low_intake', helplines: [{ name: 'BZgA Beratung zu Essstörungen', phone: '0221 892031', url: 'https://www.bzga-essstoerungen.de' }] },
      checkin.state === 'due' && mode !== 'partial' && { kind: 'checkin_due' },
      mode === 'partial' && { kind: 'partial_days', dates: summary(addDays(today, -60), today).partial_dates.slice(0, 3) },
    ].filter((n) => n && !dismissed.has(n.kind)),
  dismiss_notice: (a) => (dismissed.add(a.kind), null),
  today: () => today,
  day: (a) => (mode === 'errors' ? fail('storage') : day(a.date)),
  history: (a) => eachDay(a.from, a.to).map(row),
  summary: (a) => summary(a.from, a.to),
  weeks: (a) => {
    const from = startOfWeek(a.from, settings.week_start);
    return eachDay(from, a.to).filter((_, i) => i % 7 === 0).map((d) => summary(d, addDays(d, 6)));
  },
  preview_entry: (a) => {
    if (a.entry_id) {
      const e = entries.find((x) => x.id === a.entry_id)!;
      const f = find(e.food_id!);
      const n = times(e.nutrients, perBasis(f, a.amount) / perBasis(f, e.amount!));
      const v = a.use_current_values ? times(n, 1.08) : n;
      return { nutrients: v, share: shareOf(v) };
    }
    const f = find(a.food_id);
    const n = times(f.nutrients, perBasis(f, a.amount));
    return { nutrients: n, share: shareOf(n) };
  },
  log_entries: (a) => {
    const made = (a.items as LogItem[]).map((i) => ('quick' in i ? quick(a.date, a.meal_id, i.quick) : entry(a.date, a.meal_id, own(i.food_id), i.amount)));
    entries = [...entries, ...made];
    return made;
  },
  update_entry: (a) => {
    const e = entries.find((x) => x.id === a.id) ?? fail('not_found');
    let u: Entry = { ...e, date: a.date ?? e.date, meal_id: a.meal_id ?? e.meal_id };
    if (a.quick) u = { ...quick(u.date, u.meal_id, a.quick), id: e.id };
    if (a.amount) {
      const f = find(e.food_id!);
      const n = times(e.nutrients, perBasis(f, a.amount) / perBasis(f, e.amount!));
      u = { ...u, amount: a.amount, amount_label: labelOf(f, a.amount), nutrients: n };
    }
    if (a.use_current_values) u.food_changed = false;
    entries = entries.map((x) => (x.id === a.id ? u : x));
    return u;
  },
  delete_entries: (a) => {
    for (const e of entries) if (a.ids.includes(e.id)) deleted.set(e.id, e);
    entries = entries.filter((e) => !a.ids.includes(e.id));
    return null;
  },
  restore_entries: (a) => {
    entries = [...entries, ...a.ids.flatMap((id: number) => deleted.get(id) ?? [])];
    return null;
  },
  copy_entries: (a) => {
    const made = entries.filter((e) => a.entry_ids.includes(e.id)).map((e) => ({ ...e, id: ++next, date: a.to_date, meal_id: a.to_meal_id ?? e.meal_id }));
    entries = [...entries, ...made];
    return made;
  },
  set_day_mark: (a) => (marks.set(a.date, a.mark), null),
  suggestions: (a) => {
    const mine = foods.filter((f) => f.saved && !f.archived).map(out);
    const last = eachDay(addDays(a.date, -14), addDays(a.date, -1)).reverse().map((d) => on(d).filter((e) => e.meal_id === a.meal_id)).find((l) => l.length);
    return {
      recent: mine.slice(0, 9), frequent: mine.slice(3, 10), favourites: mine.filter((f) => f.favourite), saved_meals: meals.map(savedMeal),
      last_time: last ? { date: last[0].date, entry_ids: last.map((e) => e.id), names: last.map((e) => e.name), kcal: sum(last) } : null,
    };
  },
  parse_text: (a) =>
    (a.text as string).split(/\s*(?:,(?!\d)|;|\n|\+| und | and )\s*/).filter(Boolean).map((raw): ParsedItem => {
      const m = /^([\d.,]+)?\s*(g|ml|kg|l)?\s*(.*)$/i.exec(raw)!;
      const q = m[1] ? Number(m[1].replace(',', '.')) : null;
      if (/^kcal/i.test(m[3]) && q) return { raw, amount: null, count: null, quick_kcal: q, matches: [] };
      const found = m[3] ? foods.filter((f) => matches(f, m[3])).sort((x, y) => Number(y.saved) - Number(x.saved)).slice(0, 5) : [];
      const first = found[0];
      const portion = first?.portions[0];
      const amount: Amount | null =
        q === null ? null : m[2] ? g(q, m[2].toLowerCase() as Unit) : portion ? { quantity: q, unit: 'portion', portion_id: portion.id } : first?.serving_size ? g(q, 'serving') : null;
      return { raw, amount, count: q !== null && !amount && first ? q : null, quick_kcal: null, matches: found.map(out) };
    }),
  meal_slots: () => slots,
  save_meal_slots: (a) => (slots = a.slots.map((s: MealSlot) => ({ ...s, id: s.id || ++next }))),
  search_foods: (a) => {
    const list = foods.filter((f) => f.saved && !f.archived && matches(f, a.query) && (a.filter === 'favourites' ? f.favourite : a.filter === 'recipes' ? f.kind === 'recipe' : true));
    return { items: list.slice(a.offset ?? 0, (a.offset ?? 0) + (a.limit ?? 50)).map(out), total: list.length };
  },
  search_table: async (a) => {
    if (mode === 'tablefail') fail('table_unavailable');
    if (mode === 'tableslow') await new Promise((r) => setTimeout(r, 4000));
    const list = a.query.trim() ? foods.filter((f) => !f.saved && matches(f, a.query)) : [];
    const from = a.offset ?? 0;
    return {
      items: list.slice(from, from + (a.limit ?? 8)).map((f) => ({ food: out(f), matched: fold(f.names[li()]).includes(fold(a.query.trim())) ? null : a.query.trim() })),
      total: list.length,
    };
  },
  data_sources: () => [
    { key: 'bls', title: 'Bundeslebensmittelschlüssel (BLS)', version: '4.0', citation: 'Max Rubner-Institut (2025): Bundeslebensmittelschlüssel, Version 4.0. Karlsruhe.', url: 'https://blsdb.de', license: 'CC BY 4.0', license_url: 'https://creativecommons.org/licenses/by/4.0/', foods: 6628 },
    { key: 'usda', title: 'USDA FoodData Central', version: 'SR Legacy 2018, FNDDS 2021–2023', citation: 'U.S. Department of Agriculture, Agricultural Research Service.', url: 'https://fdc.nal.usda.gov', license: 'CC0 1.0', license_url: 'https://creativecommons.org/publicdomain/zero/1.0/', foods: 33 },
    { key: 'openfoodfacts', title: 'Open Food Facts', version: null, citation: 'Open Food Facts contributors.', url: 'https://world.openfoodfacts.org', license: 'ODbL 1.0', license_url: 'https://opendatacommons.org/licenses/odbl/1-0/', foods: null },
  ],
  food: (a) => out(find(a.id)),
  check_food: (a) => check(a.food),
  save_food: (a) => {
    const d = a.food as FoodDraft;
    if (!d.name.trim()) fail('validation', { fields: [{ field: 'food.name', code: 'required' }] });
    confirmOr(check(d).warnings, a.confirm);
    const old = d.id === null ? null : own(d.id);
    const made = food({ ...(old ?? {}), ...d, names: [d.name, d.name], n: d.nutrients, ref: old?.ref ?? null, id: undefined } as unknown as Row, old?.id ?? ++next, true);
    made.source = d.source;
    foods = old ? foods.map((f) => (f === old ? made : f)) : [made, ...foods];
    return out(made);
  },
  set_favourite: (a) => {
    const f = a.favourite ? own(a.id) : find(a.id);
    f.favourite = a.favourite;
    return out(f);
  },
  archive_food: (a) => ((find(a.id).archived = true), null),
  restore_food: (a) => {
    find(a.id).archived = false;
    return out(find(a.id));
  },
  lookup_code: (a): CodeResult => {
    const c = (a.code as string).trim();
    if (settings.online_lookup !== true) return { kind: 'lookup_off', code: c };
    const mine = foods.find((f) => f.code && f.code.endsWith(c));
    if (mine) return { kind: 'own', code: c, food: out(mine) };
    if (!/^\d+$/.test(c)) return { kind: 'custom', code: c };
    if (c === '1') return { kind: 'offline', code: c };
    if (c === '2') return { kind: 'rate_limited', code: c, retry_after_s: 12 };
    if (c.length !== 13) return { kind: 'invalid', code: c };
    if (c.startsWith('2')) return { kind: 'restricted', code: c };
    if (c.startsWith('9')) return { kind: 'not_found', code: c };
    const d: FoodDraft = {
      id: null, name: 'Erdnussbutter crunchy', brand: 'dmBio', code: c, source: 'openfoodfacts', verified: false, prep: null, basis: 'per100', measure: 'g', serving_size: null,
      serving_label: null, density_g_per_ml: null, portions: [], carb_basis: 'eu', nutrients: label(626, 51, 7.1, 11, 5.5, 7.4, 27, 0.01),
    };
    return { kind: 'found', code: c, draft: d, check: check(d), cached: false };
  },
  search_catalog: () => [],
  search_online: (a) => {
    if (settings.online_lookup !== true) return { kind: 'lookup_off', code: null };
    if (/xyz/.test(a.query)) return { kind: 'results', items: [] };
    return { kind: 'results', items: [1, 2, 3].map((i) => {
      const n = label(60 + i, 0.2, 0.1, 4 + i, 4, 0, 10, 0.1);
      const d: FoodDraft = { id: null, name: `${a.query} ${['Natur', 'Vanille', 'Himbeere'][i - 1]}`, brand: 'Milbona', code: `400000000000${i}`, source: 'openfoodfacts', verified: false, prep: null, basis: 'per100', measure: 'g', serving_size: null, serving_label: null, density_g_per_ml: null, portions: [], carb_basis: 'eu', nutrients: n };
      return { draft: d, share: shareOf(full(n)), own_food_id: i === 1 ? 4 : null };
    }) };
  },
  recipe: (a) => recipe(a.food_id),
  preview_recipe: (a) => recipePreview(a.recipe),
  save_recipe: (a) => {
    const d = a.recipe as RecipeDraft;
    const items = d.ingredients.map((i) => ({ ...i, food_id: own(i.food_id).id }));
    const p = recipePreview({ ...d, ingredients: items });
    const per = p.per_100g ?? p.per_serving;
    const id = d.food_id ?? ++next;
    const f = food({ names: [d.name, d.name], n: per, kind: 'recipe', source: 'recipe', basis: p.per_100g ? 'per100' : 'serving', serving_size: d.cooked_weight_g ? d.cooked_weight_g / d.servings : null }, id, true);
    foods = d.food_id ? foods.map((x) => (x.id === id ? f : x)) : [f, ...foods];
    recipes.set(id, { ...d, ingredients: items, food_id: id });
    return recipe(id);
  },
  saved_meals: () => meals.map(savedMeal),
  save_meal: (a) => {
    const items = a.items ?? entries.filter((e) => a.entry_ids.includes(e.id) && e.food_id).map((e) => ({ food_id: e.food_id, amount: e.amount }));
    const m = { id: a.id ?? ++next, name: a.name, items: items.map((i: { food_id: number; amount: Amount }) => ({ ...i, food_id: own(i.food_id).id })) };
    meals = a.id ? meals.map((x) => (x.id === a.id ? m : x)) : [...meals, m];
    return savedMeal(m);
  },
  delete_meal: (a) => ((meals = meals.filter((m) => m.id !== a.id)), null),
  log_meal: (a) => {
    const made = meals.find((m) => m.id === a.id)!.items.map((i) => entry(a.date, a.meal_id, find(i.food_id), i.amount));
    entries = [...entries, ...made];
    return made;
  },
  weights: (a) => ({
    points: weights.filter((w) => w.date >= a.from && w.date <= a.to), latest: weights[weights.length - 1] ?? null, rate_kg_per_week: weights.length > 5 ? -0.24 : null,
    goal_weight_kg: profile?.goal_weight_kg ?? null, goal_range: profile ? { earliest: addDays(today, 84), latest: addDays(today, 138) } : null,
  }),
  save_weight: (a) => {
    const trend = trendNow() ?? a.kg;
    if (Math.abs(a.kg - trend) > 4 && !a.confirm?.includes('unusual_weight')) fail('needs_confirmation', { warnings: [{ code: 'unusual_weight', severity: 'confirm', params: { kg: a.kg, trend_kg: trend } }] });
    const p: WeightPoint = { id: ++next, date: a.date, kg: a.kg, trend_kg: trend + (a.kg - trend) * 0.14, source: 'manual' };
    weights = [...weights.filter((w) => w.date !== a.date), p].sort((x, y) => (x.date < y.date ? -1 : 1));
    return p;
  },
  delete_weight: (a) => ((weights = weights.filter((w) => w.id !== a.id)), null),
  measurements: (a) => measures.filter((m) => m.date >= a.from && m.date <= a.to),
  save_measurement: (a) => {
    const m = { id: ++next, ...a };
    measures = [...measures, m];
    return m;
  },
  delete_measurement: (a) => ((measures = measures.filter((m) => m.id !== a.id)), null),
  activities: () => [['17190', 'Walking', 3.8], ['17200', 'Walking, brisk', 4.8], ['12020', 'Jogging', 7.5], ['01030', 'Cycling', 7], ['02054', 'Weights', 3.5], ['02150', 'Yoga', 2.3]].map(([code, name, met]) => ({ code, name, met })),
  save_exercise: (a) => {
    const d = a.exercise as ExerciseDraft;
    const e: Exercise = { id: d.id ?? ++next, date: d.date, activity_code: d.activity_code ?? null, name: d.name, met: d.met, duration_min: d.duration_min, net_kcal: d.active_kcal ?? ((d.met! - 1) * 71 * d.duration_min!) / 60, credit_kcal: 0 };
    exercises = d.id ? exercises.map((x) => (x.id === d.id ? e : x)) : [...exercises, e];
    return e;
  },
  delete_exercise: (a) => ((exercises = exercises.filter((e) => e.id !== a.id)), null),
  add_water: (a) => (water.push({ id: ++next, ml: a.ml, at: `${a.date}T10:00:00Z`, date: a.date }), null),
  delete_water: (a) => ((water = water.filter((w) => w.id !== a.id)), null),
  plan,
  preview_plan: (a) => calc(a.profile, a.weight_kg ?? trendNow() ?? 70),
  save_plan: (a) => {
    const kg = a.weight_kg ?? trendNow() ?? 70;
    const c = calc(a.profile, kg);
    confirmOr(c.warnings, a.confirm ?? []);
    profile = a.profile;
    if (a.weight_kg) ops.save_weight({ date: today, kg: a.weight_kg, confirm: ['unusual_weight'] });
    target = { kcal: c.target_kcal, protein_g: c.protein_g, carbs_g: c.carbs_g, fat_g: c.fat_g, weekday_shift_kcal: a.weekday_shift_kcal ?? [0, 0, 0, 0, 0, 0, 0] };
    if (checkin.state === 'no_plan') checkin = { state: 'collecting', logged_days_needed: 10, weigh_ins_needed: 5, span_days_needed: 14, partial_dates: [] };
    return plan();
  },
  balance_target: (a) => {
    const d: TargetDraft = { ...a.target };
    const per = { protein: PER_G.protein, carbs: PER_G.carbs, fat: PER_G.fat };
    if (a.field === 'kcal') {
      const f = a.value / d.kcal;
      Object.assign(d, { kcal: a.value, protein_g: d.protein_g * f, carbs_g: d.carbs_g * f, fat_g: d.fat_g * f });
    } else {
      const key = `${a.field}_g` as 'protein_g';
      d[key] = a.as === 'percent' ? (d.kcal * a.value) / 100 / per[a.field as 'fat'] : a.value;
      if (a.field === 'carbs') d.fat_g = (d.kcal - d.protein_g * per.protein - d.carbs_g * per.carbs) / per.fat;
      else d.carbs_g = (d.kcal - d.protein_g * per.protein - d.fat_g * per.fat) / per.carbs;
    }
    const warnings: Warning[] = [];
    if (d.kcal < 800) warnings.push({ code: 'below_800', severity: 'block', params: { kcal: d.kcal, floor_kcal: 1200 } });
    else if (d.kcal < 1200) warnings.push({ code: 'below_floor', severity: 'confirm', params: { kcal: d.kcal, floor_kcal: 1200 } });
    if (d.carbs_g < 0) warnings.push({ code: 'negative_carbs', severity: 'block', params: { kcal: d.kcal, protein_fat_kcal: 0 } });
    return { target: d, split_pct: pctOf(d), warnings };
  },
  save_target: (a) => {
    confirmOr((ops.balance_target({ target: a.target, field: 'kcal', value: a.target.kcal }) as { warnings: Warning[] }).warnings, a.confirm);
    target = a.target;
    return plan();
  },
  answer_checkin: (a) => {
    if (checkin.state === 'due' && a.decision === 'accept') target = checkin.proposal.target;
    checkin = { state: 'waiting', next: addDays(today, 7), last: null };
    return plan();
  },
  nutrients: () =>
    KEYS.filter((k) => k !== 'kj').map((key, i) => {
      const of = 184;
      const known = i < 9 ? of - i * 3 : key === 'salt_g' ? 170 : i % 3 ? 0 : 60;
      const refs: Partial<Record<NutrientKey, object>> = { fibre_g: { kind: 'at_least', amount: 30, source: 'DGE' }, salt_g: { kind: 'at_most', amount: 6, source: 'DGE' }, saturated_g: { kind: 'at_most', amount: 22, source: 'EFSA' }, vitamin_c_mg: { kind: 'at_least', amount: 95, source: 'DGE' } };
      return { key, avg_per_day: known ? { kcal: 1910, protein_g: 104, carbs_g: 201, sugars_g: 48, added_sugars_g: 12, fat_g: 63, saturated_g: 19, fibre_g: 27, salt_g: 5.1 }[key as string] ?? 14 + i : null, known, of, reference: refs[key] ?? null };
    }),
  export_data: (a) => [{ name: `macrolog.${a.format}`, mime: 'application/json', content: '{}' }],
  preview_import: () => ({ foods: 42, entries: 1204, weights: 61, from: '2026-08-01', to: today }),
  import_data: () => null,
  delete_all_data: () => null,
};

export function useFixtures(name: string) {
  const d = new Date();
  today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  lang = document.documentElement.lang === 'de' ? 'de' : 'en';
  seed(name);
  const run: Transport = async (req) => {
    lang = req.ctx.lang;
    const op = ops[req.op] ?? fail('bad_request');
    if (name === 'loading' && req.op === 'day') await new Promise(() => {});
    await new Promise((r) => setTimeout(r, 4));
    return structuredClone(await op(req.args));
  };
  setTransport(run);
}

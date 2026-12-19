/*
 * The contract between the interface and the engine (crates/domain). Binding for both sides;
 * rules live in docs/redesign/PLAN.md (§ numbers below refer to it).
 *
 * Conventions
 * - Wire names are exactly these: snake_case ops, args and fields.
 * - Units are in the field name: _g, _mg, _ug, _ml, _cm, _kg, _min, _pct (0–100), kcal, kj.
 * - `null` means unknown or not set. It never means 0. Never turn it into 0.
 * - Numbers are unrounded. Round once, for display, in ui/src/format.ts.
 * - The interface does no nutrition maths: use preview_entry, check_food, preview_plan and
 *   balance_target. Linear display conversions (kg to lb, kcal to kJ) belong in format.ts.
 * - Every call is atomic: it changes everything it says or nothing.
 * - The engine returns codes, keys and the user's own text, never sentences. The few names it does
 *   supply (table foods, their portions, default meals in exports) are in ctx.lang. PLAN §4.18
 *
 * Transport: {op, args, ctx} through the Tauri command `rpc`, POST /api/rpc, or local.ts.
 * Success is the bare result. Failure is {"error": ErrorBody} with a 4xx/5xx status over HTTP,
 * and a rejected ErrorBody from Tauri and local.ts. Callers always see an ApiError.
 */
import { invoke } from '@tauri-apps/api/core';

// ---- scalars ----

/** Diary day, 'YYYY-MM-DD'. A local calendar date; never derived again from a timestamp. */
export type DiaryDate = string;
/** UTC instant, 'YYYY-MM-DDTHH:MM:SSZ'. */
export type Instant = string;
/** Languages of the interface. 'system' is resolved before it gets here. */
export type Lang = 'de' | 'en';

// ---- nutrients ----

/** Absolute amounts, or amounts per food basis. Every field except `kcal` may be unknown. */
export interface Nutrients {
  /** As declared on the label; worked out from kJ only when the label has no kcal. */
  kcal: number;
  /** As declared; null when not declared. Never filled in as kcal × 4.184 on a food. */
  kj: number | null;
  protein_g: number | null;
  /** On a Food: as declared, see `carb_basis`. Everywhere else: available carbohydrate (no fibre). */
  carbs_g: number | null;
  sugars_g: number | null;
  added_sugars_g: number | null;
  fat_g: number | null;
  saturated_g: number | null;
  fibre_g: number | null;
  /** Includes erythritol. */
  polyols_g: number | null;
  erythritol_g: number | null;
  alcohol_g: number | null;
  organic_acids_g: number | null;
  /** The stored value for salt and sodium. */
  sodium_mg: number | null;
  /** Always sodium_mg × 2.5 / 1000. On input, a non-null salt_g wins over sodium_mg. */
  salt_g: number | null;
  // Stored, exported and reported with completeness; no entry fields for them in this round.
  vitamin_a_ug_rae: number | null;
  vitamin_c_mg: number | null;
  vitamin_d_ug: number | null;
  vitamin_e_mg: number | null;
  vitamin_b12_ug: number | null;
  niacin_mg_ne: number | null;
  folate_ug_dfe: number | null;
  calcium_mg: number | null;
  iron_mg: number | null;
  magnesium_mg: number | null;
  potassium_mg: number | null;
  zinc_mg: number | null;
  iodine_ug: number | null;
}
export type NutrientKey = keyof Nutrients;
/** Input form: leave out or null what is unknown. Give kcal or kj (or both). */
export type NutrientsInput = { [K in NutrientKey]?: number | null };

/** A sum that says how much of it is known. value is null when entries exist but none has it. */
export interface Total {
  value: number | null;
  /** Entries that have this nutrient. */
  known: number;
  /** Entries in the sum. 0 entries gives value 0. */
  of: number;
}
/** totals.kj adds declared kJ, and kcal × 4.184 where none was declared. */
export type Totals = Record<NutrientKey, Total>;

/**
 * Where the energy comes from, as fractions that add up to 1 (all 0 when kcal is 0). Widths of
 * the cloth and swatches. `other` = alcohol, fibre, polyols. `unknown` = macros not recorded.
 */
export interface EnergyShare {
  protein: number;
  carbs: number;
  fat: number;
  other: number;
  unknown: number;
}

// ---- amounts ----

export type Unit =
  | 'g' | 'kg' | 'oz' | 'lb'
  | 'ml' | 'l' | 'tsp' | 'tbsp' | 'fl_oz' | 'cup'
  | 'serving'
  | 'portion';

export interface Amount {
  /** Greater than 0. */
  quantity: number;
  unit: Unit;
  /** Required when unit is 'portion', otherwise null. */
  portion_id: number | null;
}

/** A named portion of one food: "1 slice" = 32 g. `size` is in the food's `measure`. */
export interface Portion {
  /** Ids are unique within the food. Use 0 or a negative id for a new portion. */
  id: number;
  label: string;
  size: number;
}

// ---- foods ----

export type FoodKind = 'food' | 'recipe';
/**
 * 'bls' and 'usda': from the built-in food table, values unchanged. Editing the values makes it
 * 'manual'. `source` in a FoodDraft is never set to these two by the interface.
 */
export type FoodSource = 'manual' | 'openfoodfacts' | 'recipe' | 'import' | 'bls' | 'usda';
/** What the nutrient values refer to: 100 g or 100 ml (see `measure`), or one serving. */
export type Basis = 'per100' | 'serving';
export type Measure = 'g' | 'ml';
/** 'eu': carbohydrate without fibre. 'us': total carbohydrate with fibre in it. §4.7 */
export type CarbBasis = 'eu' | 'us';
/** Which state the values are for; shown next to the name when not null. */
export type Prep = 'raw' | 'cooked';

export interface FoodDraft {
  /** null for a new food. */
  id: number | null;
  name: string;
  brand: string | null;
  /** Barcode, QR text or any label of your own. Product codes are stored as 14 digits. */
  code: string | null;
  source: FoodSource;
  /** "I checked this against the label." */
  verified: boolean;
  prep: Prep | null;
  basis: Basis;
  measure: Measure;
  /** One serving in `measure`. May be null; then basis 'serving' can only be logged in servings. */
  serving_size: number | null;
  serving_label: string | null;
  /** Needed to cross between weight and volume. */
  density_g_per_ml: number | null;
  portions: Portion[];
  carb_basis: CarbBasis;
  /** Values per basis. */
  nutrients: NutrientsInput;
}

export interface Food extends Omit<FoodDraft, 'id' | 'nutrients'> {
  /**
   * Negative: a food from the built-in table that isn't yours yet (`saved` false). Use it like any
   * other id. log_entries, save_food, save_recipe, save_meal and set_favourite(true) make it yours
   * on the way and answer with its real id. The negative id keeps working and means the same food.
   */
  id: number;
  /** '' while `saved` is false. */
  uid: string;
  /** false for table foods you haven't used. Ask for an amount before logging one. §4.17 */
  saved: boolean;
  /** Where it came from in the built-in table, 'bls:F110100' or 'usda:174272'. Stays after edits. */
  ref: string | null;
  /** Table foods until renamed: the name in the other language. null when the source has none. */
  alt_name: string | null;
  /** Language of `name` when it isn't ctx.lang: USDA names exist in English only. For `lang=`. */
  name_lang: Lang | null;
  /** 'usda' when portions or density of a BLS food were taken from USDA. */
  portions_source: 'usda' | null;
  kind: FoodKind;
  nutrients: Nutrients;
  favourite: boolean;
  archived: boolean;
  /** Goes up whenever nutrients, basis or serving size change. */
  version: number;
  share: EnergyShare;
  /** Units this food can be logged in, best first. */
  units: Unit[];
  /** Last amount used, else one serving, else 100 g/ml; with what it comes to. */
  suggested: { amount: Amount; amount_label: string | null; nutrients: Nutrients };
  /** Confirm-level warnings that were accepted when it was saved. */
  accepted_warnings: WarningCode[];
  updated_at: Instant;
}

export interface FoodCheck {
  /** severity 'block' stops saving, 'confirm' needs its code in `confirm`, 'info' is a note. */
  warnings: Warning[];
  /** null unless kcal, protein, carbs and fat are all known. Per basis. */
  energy: { declared_kcal: number; computed_kcal: number; computed_kj: number; deviation_pct: number } | null;
  /** Available carbohydrate per basis. null when carbs are unknown. */
  net_carbs_g: number | null;
  /** null while there is no energy value. */
  share: EnergyShare | null;
}

export type FoodFilter = 'all' | 'favourites' | 'recipes';

/** A hit in the built-in food table. */
export interface TableHit {
  food: Food;
  /** The other name or search word that matched, when `food.name` itself doesn't. Show it beside. */
  matched: string | null;
}

/** For About and the source line of a food. Titles and citations are shown as they are. */
export interface DataSource {
  key: 'bls' | 'usda' | 'openfoodfacts';
  title: string;
  version: string | null;
  citation: string;
  url: string;
  license: string;
  license_url: string;
  /** Foods taken from it. null for Open Food Facts. */
  foods: number | null;
}

/** What to do with a scanned or typed code. `code` is normalised where it is a product code. */
export type CodeResult =
  | { kind: 'own'; code: string; food: Food }
  | { kind: 'found'; code: string; draft: FoodDraft; check: FoodCheck; cached: boolean; catalog_source?: string }
  | { kind: 'not_found'; code: string }
  /** 20–29 and other in-store numbers: never looked up. Offer search. */
  | { kind: 'restricted'; code: string }
  /** Right length, wrong check digit: misread or mistyped. */
  | { kind: 'invalid'; code: string }
  /** Not a product code and not attached to a food yet. */
  | { kind: 'custom'; code: string }
  | OnlineProblem;

/** Online lookup could not run. The rest of the app keeps working. */
export type OnlineProblem =
  /** The user has not allowed lookups yet (settings.online_lookup is null or false). */
  | { kind: 'lookup_off'; code: string | null }
  | { kind: 'offline'; code: string | null }
  | { kind: 'rate_limited'; code: string | null; retry_after_s: number };

export type CatalogProduct = { draft: FoodDraft; share: EnergyShare; source: string };

export type OnlineSearch =
  | { kind: 'results'; items: { draft: FoodDraft; share: EnergyShare; own_food_id: number | null }[] }
  | OnlineProblem;

// ---- recipes and saved meals ----

export interface RecipeDraft {
  /** The recipe's food id; null for a new one. */
  food_id: number | null;
  name: string;
  /** Adding a recipe to itself, directly or through another, is an error. */
  ingredients: { food_id: number; amount: Amount }[];
  /** Weight of the finished dish. null: values are per serving instead of per 100 g. */
  cooked_weight_g: number | null;
  /** More than 0; may be a fraction. */
  servings: number;
}
export interface RecipePreview {
  ingredients: {
    food_id: number;
    name: string;
    amount: Amount;
    amount_label: string | null;
    nutrients: Nutrients;
    share: EnergyShare;
    archived: boolean;
  }[];
  /** Whole dish. A nutrient is null when any ingredient lacks it. */
  total: Nutrients;
  per_serving: Nutrients;
  /** null without a cooked weight. */
  per_100g: Nutrients | null;
  /** null when an ingredient has no known weight. */
  raw_weight_g: number | null;
  yield_factor: number | null;
  /** For each nutrient that is null in `total`: names of the ingredients without it. */
  missing: Partial<Record<NutrientKey, string[]>>;
}
export interface Recipe extends RecipePreview {
  food: Food;
  cooked_weight_g: number | null;
  servings: number;
  /** An ingredient's values changed since the recipe was saved. Saving it again updates it. */
  stale: boolean;
}

export interface SavedMeal {
  id: number;
  name: string;
  items: {
    food_id: number;
    name: string;
    amount: Amount;
    amount_label: string | null;
    nutrients: Nutrients;
    share: EnergyShare;
  }[];
  kcal: number;
  share: EnergyShare;
}

// ---- diary ----

export interface MealSlot {
  id: number;
  /** Own name. While `key` is set, show the translated default instead. */
  name: string;
  /** One of the four default meals, not renamed. Send null once the user types a name. */
  key: 'breakfast' | 'lunch' | 'dinner' | 'snacks' | null;
  /** Local minutes after midnight, for choosing the meal you're probably logging. */
  from_min: number | null;
  to_min: number | null;
}

export type EntryKind = 'food' | 'recipe' | 'quick';

export interface QuickValues {
  /** null: no name; the entry then has `unnamed` true. */
  name: string | null;
  kcal: number;
  protein_g: number | null;
  carbs_g: number | null;
  fat_g: number | null;
}

export interface Entry {
  id: number;
  uid: string;
  date: DiaryDate;
  meal_id: number;
  logged_at: Instant;
  kind: EntryKind;
  food_id: number | null;
  /** As it was when logged, in the language of that moment. '' when `unnamed`. */
  name: string;
  /** A quick add without a name: show the translated "Quick add". */
  unnamed: boolean;
  brand: string | null;
  /** null for quick adds. */
  amount: Amount | null;
  /** Name of the portion or serving when logged ("slice"). null for plain units. */
  amount_label: string | null;
  /** The snapshot. Later edits to the food never change it. */
  nutrients: Nutrients;
  share: EnergyShare;
  /** The food has newer values. update_entry with use_current_values picks them up. */
  food_changed: boolean;
  updated_at: Instant;
}

export type LogItem = { food_id: number; amount: Amount } | { quick: QuickValues };

/** 'auto': no mark. Whether it counts is decided by §4.4. */
export type DayMark = 'auto' | 'complete' | 'incomplete';

export interface DayTarget {
  target_id: number;
  /** For this date, weekday shift included. */
  kcal: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  /** Exercise added to this day. 0 when the target already includes it. */
  exercise_credit_kcal: number;
  /** kcal + exercise_credit_kcal − eaten. Negative when over. */
  remaining_kcal: number;
  /** Eaten against kcal + credit: within 5% is 'around'. For the hidden-numbers view. */
  position: 'below' | 'around' | 'above';
}

export type NotCounted = 'empty' | 'incomplete' | 'today' | 'looks_partial' | 'future';

export interface Day {
  date: DiaryDate;
  is_today: boolean;
  /** All slots in order, also empty ones, plus removed slots that still have entries. */
  meals: { slot: MealSlot; entries: Entry[]; totals: Totals }[];
  totals: Totals;
  /** null until a target exists that covers this date. */
  target: DayTarget | null;
  mark: DayMark;
  /** Whether the day is used in averages and expenditure, and why not if it isn't. */
  counted: boolean;
  not_counted_reason: NotCounted | null;
  exercises: Exercise[];
  /** How the target in force treats exercise. null without a target. */
  exercise_model: ExerciseModel | null;
  water_ml: number;
  water: { id: number; ml: number; at: Instant }[];
  /** The weigh-in of this date. */
  weight: WeightPoint | null;
  /** Slot for the current time of day. */
  suggested_meal_id: number;
}

export interface DayRow {
  date: DiaryDate;
  entries: number;
  mark: DayMark;
  counted: boolean;
  not_counted_reason: NotCounted | null;
  /** null when nothing was logged. Missing, not 0. */
  kcal: number | null;
  protein_g: number | null;
  carbs_g: number | null;
  fat_g: number | null;
  /** null without a target for this date. Exercise credit included. */
  target_kcal: number | null;
  /** One band per entry in meal order, for drawing the day's cloth. */
  bands: { kcal: number; share: EnergyShare; meal_id: number }[];
}

export interface PeriodSummary {
  from: DiaryDate;
  to: DiaryDate;
  days: number;
  /** Days with at least one entry, up to today. */
  logged_days: number;
  /** Days the averages use. */
  counted_days: number;
  /** Per counted day. null when there are none. */
  avg: { kcal: number; protein_g: number | null; carbs_g: number | null; fat_g: number | null } | null;
  /** Where the energy of the counted days came from. null when there are none. */
  share: EnergyShare | null;
  /** Average target over the same counted days. */
  avg_target_kcal: number | null;
  /** Logged days left out because they look partial and have no mark. */
  partial_dates: DiaryDate[];
}

export interface Suggestions {
  /** Most recently used in this meal, newest first, at most 12. */
  recent: Food[];
  /** Most often used in this meal in the last 60 days, at most 12. */
  frequent: Food[];
  favourites: Food[];
  saved_meals: SavedMeal[];
  /** Last earlier day with entries in this meal, for "Copy". */
  last_time: { date: DiaryDate; entry_ids: number[]; names: string[]; kcal: number } | null;
}

/** One line of "200 g skyr, 2 eggs, 300 kcal". Always shown for confirmation. §4.12 */
export interface ParsedItem {
  raw: string;
  /** null when no amount was written; use the food's `suggested`. */
  amount: Amount | null;
  /**
   * A bare number that can't be an amount, because the first match has no serving or portion
   * ("2 tofu"). `amount` is null then. Ask for the weight; never log `suggested` in its place.
   */
  count: number | null;
  /** Set when the line is energy only ("300 kcal"); then matches is empty. */
  quick_kcal: number | null;
  /** Own and table foods, best first, at most 5. Empty: nothing found. */
  matches: Food[];
}

// ---- weight and body ----

export interface WeightPoint {
  id: number;
  date: DiaryDate;
  kg: number;
  /** Smoothed up to and including this day. Show this, not kg. */
  trend_kg: number;
  source: 'manual' | 'import' | 'health';
}
export interface WeightReport {
  /** Oldest first, inside from..to. The trend still uses all earlier weigh-ins. */
  points: WeightPoint[];
  latest: WeightPoint | null;
  /** Slope over the last 28 days. null when there isn't enough data (§4.5). */
  rate_kg_per_week: number | null;
  goal_weight_kg: number | null;
  /** null while the trend is flat, going the other way, or more than 2 years out. */
  goal_range: { earliest: DiaryDate; latest: DiaryDate } | null;
}

export type MeasurementKind = 'waist' | 'hips' | 'chest' | 'arm' | 'thigh';
export interface Measurement {
  id: number;
  date: DiaryDate;
  kind: MeasurementKind;
  cm: number;
}

// ---- exercise ----

/** 'static': inside the activity factor. 'low_pal': added on top. 'adaptive': inside the measured burn. */
export type ExerciseModel = 'static' | 'low_pal' | 'adaptive';
export interface Activity {
  /** 2024 Compendium code, always 5 digits. The key for the translated name. */
  code: string;
  /** English, fallback only. */
  name: string;
  met: number;
}
export interface Exercise {
  id: number;
  date: DiaryDate;
  /** Set when it was chosen from `activities`: show the translated name. Else show `name`. */
  activity_code: string | null;
  name: string;
  met: number | null;
  duration_min: number | null;
  /** Without resting energy. */
  net_kcal: number;
  /** What this adds to the day: 0 unless the model is 'low_pal'. */
  credit_kcal: number;
}
export interface ExerciseDraft {
  id: number | null;
  date: DiaryDate;
  /** From `activities`, when the user didn't type a name of their own. */
  activity_code?: string | null;
  name: string;
  /** Either met and duration_min, or active_kcal from a watch (already without resting energy). */
  met: number | null;
  duration_min: number | null;
  active_kcal: number | null;
}

// ---- profile, targets, check-in ----

export type SexForCalc = 'female' | 'male' | 'midpoint';
export type Job = 'immobile' | 'seated' | 'seated_moving' | 'on_feet' | 'physical';
export type Goal = 'lose' | 'maintain' | 'gain';

export interface Profile {
  sex_for_calc: SexForCalc;
  birth_year: number;
  /** 1–12. */
  birth_month: number;
  height_cm: number;
  body_fat_pct: number | null;
  job: Job;
  /** Walking or moving a fair bit outside work. */
  active_leisure: boolean;
  /** Days a week with 30–60 min of sport, 0–7. */
  sport_days: number;
  pregnancy: 'none' | 'pregnant' | 'breastfeeding';
  goal: Goal;
  /** Size only, direction comes from `goal`. 0 when maintaining. */
  rate_kg_per_week: number;
  goal_weight_kg: number | null;
  protein_g_per_kg: number;
  fat_pct: number;
  /** 'adaptive' is not chosen here; it starts with the first accepted check-in. */
  exercise_model: 'static' | 'low_pal';
}

export interface Percentages {
  /** Whole numbers. The three add up to 100 (largest remainder). */
  protein: number;
  carbs: number;
  fat: number;
}

/** Every step, so the interface can show how the number came about. §4.1–4.3 */
export interface PlanCalc {
  weight_kg: number;
  age_years: number;
  bmi: number;
  resting_kcal: number;
  resting_formula: 'mifflin' | 'cunningham';
  /** null when tdee_source is 'measured'. */
  pal: number | null;
  tdee_kcal: number;
  tdee_source: 'formula' | 'measured';
  /** Negative for a deficit. */
  adjustment_kcal: number;
  /** tdee + adjustment, before rounding. */
  raw_target_kcal: number;
  /** Rounded to 10. This is what gets saved. */
  target_kcal: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  split_pct: Percentages;
  /** Weight the protein target is based on. */
  protein_weight_kg: number;
  protein_weight_source: 'current' | 'goal' | 'bmi25';
  /** Goals this person may choose, and the rates (kg/week) offered for each. */
  allowed: { goal: Goal; rates: number[] }[];
  /** Why 'lose' is missing from `allowed`, if it is. */
  no_deficit_reason: 'under_18' | 'pregnancy' | 'bmi' | null;
  warnings: Warning[];
}

export interface TargetDraft {
  kcal: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  /** Seven whole numbers, Monday first, that add up to 0. Only carbs move with them. */
  weekday_shift_kcal: number[];
}
export interface Target extends TargetDraft {
  id: number;
  /** In force from this day until the next target starts. */
  valid_from: DiaryDate;
  origin: 'plan' | 'manual' | 'checkin' | 'migrated';
  exercise_model: ExerciseModel;
  split_pct: Percentages;
}
export interface TargetBalance {
  target: TargetDraft;
  split_pct: Percentages;
  warnings: Warning[];
}

export type CheckinStatus =
  /** Needs a profile and a target first. */
  | { state: 'no_plan' }
  /** Each number is what is still missing; 0 means that part is done. */
  | {
      state: 'collecting';
      logged_days_needed: number;
      weigh_ins_needed: number;
      span_days_needed: number;
      partial_dates: DiaryDate[];
    }
  | { state: 'waiting'; next: DiaryDate; last: Checkin | null }
  /** Measured burn outside 1.0–2.5 × resting energy: the log is probably incomplete. */
  | { state: 'implausible'; measured_kcal: number; partial_dates: DiaryDate[] }
  | { state: 'due'; proposal: Checkin };

export interface Checkin {
  /** 0 in a proposal. */
  id: number;
  date: DiaryDate;
  window_from: DiaryDate;
  window_to: DiaryDate;
  counted_days: number;
  weigh_ins: number;
  avg_intake_kcal: number;
  /** Weight change over the window, from the slope of the weigh-ins. */
  weight_change_kg: number;
  /** What intake and weight say on their own. */
  measured_tdee_kcal: number;
  previous_tdee_kcal: number;
  /** Blend of the two; the new estimate. */
  tdee_kcal: number;
  previous_target_kcal: number;
  /** Change limited to 150 kcal, then rounded to 10. */
  target: TargetDraft;
  /** The limit of 150 kcal cut the change short. */
  capped: boolean;
  /** Lowering is held back because of the care notice or a safety limit. */
  held: boolean;
  warnings: Warning[];
  decision: 'accepted' | 'kept' | null;
}

export interface PlanState {
  profile: Profile | null;
  /** Trend weight today. */
  weight_kg: number | null;
  /** Target in force today. */
  target: Target | null;
  /** null without a profile or weight. */
  calc: PlanCalc | null;
  /** Newest first. */
  history: Target[];
  checkin: CheckinStatus;
  /** Answered ones, newest first. */
  checkins: Checkin[];
}

// ---- reports, notices, settings ----

export interface NutrientRow {
  key: NutrientKey;
  /** Average per counted day over the entries that have it. null: no entry has it. */
  avg_per_day: number | null;
  /** Entries with a value, and all entries, in counted days. */
  known: number;
  of: number;
  /** Only for nutrients the research gives a figure for (§4.8). */
  reference: { kind: 'at_least' | 'at_most'; amount: number; source: string } | null; // source: 'DGE', 'EFSA' or 'DGA', the same in both languages
}

export type Notice =
  /** §4.10. Neutral tone, no figures. */
  | { kind: 'care'; reason: 'low_intake' | 'fast_loss'; helplines: Helpline[] }
  | { kind: 'checkin_due' }
  | { kind: 'partial_days'; dates: DiaryDate[] };
export interface Helpline {
  name: string;
  phone: string;
  url: string | null;
}

export type Region = 'DE' | 'AT' | 'CH' | 'US' | 'GB' | 'other';

/** Kept with the data. Theme, motion, number format and language are per device, in localStorage. */
export interface Settings {
  region: Region;
  energy_unit: 'kcal' | 'kj';
  weight_unit: 'kg' | 'lb' | 'st';
  height_unit: 'cm' | 'ft';
  /** Cup, spoon and ounce sizes: §4.6. */
  household: 'metric' | 'us_recipe' | 'us_label' | 'au' | 'uk';
  /** Minutes after midnight when a new diary day starts, 0–360. */
  day_start_min: number;
  week_start: 'monday' | 'sunday' | 'saturday';
  hide_calories: boolean;
  hide_macros: boolean;
  hide_weight: boolean;
  /** Ask for a weigh-in on the Today screen. */
  weigh_in_prompt: boolean;
  /** Open Food Facts. null: not asked yet. */
  online_lookup: boolean | null;
  /** Share of logged exercise that is added under 'low_pal'. */
  exercise_share_pct: number;
  water_enabled: boolean;
  water_goal_ml: number | null;
  /** When the user agreed to keep health data here. */
  consent_at: Instant | null;
}

export interface Info {
  app_name: string;
  version: string;
  schema_version: number;
  storage: 'file' | 'browser';
  /** null in the browser build. */
  db_path: string | null;
  /** No consent and no data yet: show onboarding. */
  needs_onboarding: boolean;
  /** Data carried over from an older version, and consent not given yet: show the short notice. */
  needs_consent: boolean;
  /** Copies made before an upgrade. delete_all_data removes them too. */
  backups: { name: string; created_at: Instant; bytes: number }[];
}

export interface ExportFile {
  name: string;
  mime: string;
  content: string;
}
export interface ImportPreview {
  foods: number;
  entries: number;
  weights: number;
  from: DiaryDate | null;
  to: DiaryDate | null;
}

// ---- warnings and errors ----

export type WarningCode =
  // Food, 'block'
  | 'negative_value' | 'kcal_missing' | 'sum_over_100' | 'sodium_too_high' | 'sugars_over_carbs'
  | 'saturates_over_fat' | 'fibre_over_total_carbs'
  // Food, 'confirm'
  | 'energy_mismatch' | 'energy_too_high' | 'sum_slightly_over_100' | 'zero_kcal_label' | 'possible_duplicate'
  // Weight, 'confirm'
  | 'unusual_weight'
  // Plan, 'block'
  | 'below_800' | 'rate_too_fast' | 'deficit_not_allowed' | 'goal_weight_too_low' | 'negative_carbs' | 'under_13'
  // Plan, 'confirm'
  | 'below_floor'
  // Plan, 'info'
  | 'large_deficit' | 'protein_outside_range' | 'fat_outside_range' | 'carbs_outside_range' | 'rough_estimate';

export interface Warning {
  code: WarningCode;
  severity: 'info' | 'confirm' | 'block';
  /** Figures for the message, such as {computed_kcal, declared_kcal}. PLAN §4.13 lists them. */
  params: Record<string, number | string>;
}

export type ErrorCode =
  /** details.fields: [{field, code}]. `field` is the path in args, such as 'food.name'. */
  | 'validation'
  /** details.warnings: Warning[] with severity 'block'. */
  | 'blocked'
  /** details.warnings: send the same call again with these codes in `confirm`. */
  | 'needs_confirmation'
  /** details.food_id and details.name: the food that has this code. */
  | 'code_in_use'
  | 'not_found'
  /** No weight, portion or density to convert with. */
  | 'unit_not_convertible'
  /** Health data can't be saved before consent. */
  | 'consent_required'
  | 'import_invalid'
  /** The data was written by a newer version of the app. */
  | 'newer_schema'
  | 'storage'
  /** Browser build: the food table couldn't be downloaded. Everything else works; try again. */
  | 'table_unavailable'
  | 'bad_request'
  /** Made by this file: the local server didn't answer. */
  | 'unreachable';

export type FieldErrorCode = 'required' | 'not_a_number' | 'out_of_range' | 'invalid';

export interface ErrorBody {
  code: ErrorCode;
  /** English, for logs and as a fallback. Screens translate `code`. */
  message: string;
  details: {
    fields?: { field: string; code: FieldErrorCode }[];
    warnings?: Warning[];
    food_id?: number;
    name?: string;
  };
}

export class ApiError extends Error {
  code: ErrorCode;
  details: ErrorBody['details'];
  constructor(b: ErrorBody) {
    super(b.message);
    this.name = 'ApiError';
    this.code = b.code;
    this.details = b.details ?? {};
  }
}

// ---- transport ----

/** Sent with every call. The engine has no clock or time zone of its own. */
export interface CallContext {
  utc: Instant;
  /** Wall clock here and now, 'YYYY-MM-DDTHH:MM'. */
  local: string;
  /** Language on screen. The engine uses 'en' when it is missing. */
  lang: Lang;
}
export interface RpcRequest {
  op: string;
  args: object;
  ctx: CallContext;
}
/** Resolves with the bare result or rejects with an ErrorBody. local.ts exports `localCall` as one. */
export type Transport = (req: RpcRequest) => Promise<unknown>;

function context(): CallContext {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return {
    utc: `${d.toISOString().slice(0, 19)}Z`,
    local: `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`,
    // Set on <html> before first paint, and again when the language changes.
    lang: document.documentElement.lang.startsWith('de') ? 'de' : 'en',
  };
}

const isErrorBody = (e: unknown): e is ErrorBody =>
  typeof e === 'object' && e !== null && 'code' in e && 'message' in e;

const tauri: Transport = (req) => invoke('rpc', { req });

const http: Transport = async (req) => {
  let res: Response;
  try {
    res = await fetch('/api/rpc', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(req),
    });
  } catch {
    throw { code: 'unreachable', message: "Can't reach the local server", details: {} } satisfies ErrorBody;
  }
  const data: unknown = await res.json().catch(() => null);
  if (res.ok) return data;
  const error = (data as { error?: unknown } | null)?.error;
  if (isErrorBody(error)) throw error;
  throw { code: 'storage', message: `Server error ${res.status}`, details: {} } satisfies ErrorBody;
};

const browser: Transport = async (req) => {
  const { localCall } = await import('./local');
  return localCall(req);
};

let transport: Transport = __LOCAL_STORAGE__ ? browser : '__TAURI_INTERNALS__' in window ? tauri : http;

/** Development only: swaps in fixtures while the engine is being built. */
export function setTransport(t: Transport) {
  transport = t;
}

async function call<T>(op: string, args: object = {}): Promise<T> {
  try {
    return (await transport({ op, args, ctx: context() })) as T;
  } catch (e) {
    if (isErrorBody(e)) throw new ApiError(e);
    throw new ApiError({ code: 'storage', message: e instanceof Error ? e.message : String(e), details: {} });
  }
}

// ---- operations ----

type Confirm = WarningCode[];
type FoodAmount = { food_id: number; amount: Amount };

export const api = {
  // App
  info: () => call<Info>('info'),
  getSettings: () => call<Settings>('get_settings'),
  /** Changes only the given fields. `consent_at` is set by give_consent. */
  setSettings: (changes: Partial<Omit<Settings, 'consent_at'>>) => call<Settings>('set_settings', { changes }),
  giveConsent: () => call<Settings>('give_consent'),
  notices: () => call<Notice[]>('notices'),
  /** Hides a notice: care for 28 days, checkin_due for 2 days, partial_days for these dates. */
  dismissNotice: (kind: Notice['kind']) => call<null>('dismiss_notice', { kind }),

  // Diary
  /** The current diary day, which respects day_start_min. Never use `new Date()` for this. */
  today: () => call<DiaryDate>('today'),
  day: (date: DiaryDate) => call<Day>('day', { date }),
  /** One row for every date from..to (at most 400 days), also the empty ones. */
  history: (from: DiaryDate, to: DiaryDate) => call<DayRow[]>('history', { from, to }),
  summary: (from: DiaryDate, to: DiaryDate) => call<PeriodSummary>('summary', { from, to }),
  /** One summary per calendar week (settings.week_start) that touches from..to, oldest first. */
  weeks: (from: DiaryDate, to: DiaryDate) => call<PeriodSummary[]>('weeks', { from, to }),
  /** What an amount comes to, for a food or for changing an existing entry. Saves nothing. */
  previewEntry: (a: ({ food_id: number } | { entry_id: number; use_current_values?: boolean }) & { amount: Amount }) =>
    call<{ nutrients: Nutrients; share: EnergyShare }>('preview_entry', a),
  logEntries: (a: { date: DiaryDate; meal_id: number; items: LogItem[] }) => call<Entry[]>('log_entries', a),
  /** Rescales the snapshot. `amount` for foods, `quick` for quick adds; left-out fields stay. */
  updateEntry: (a: {
    id: number;
    date?: DiaryDate;
    meal_id?: number;
    amount?: Amount;
    quick?: QuickValues;
    use_current_values?: boolean;
  }) => call<Entry>('update_entry', a),
  deleteEntries: (ids: number[]) => call<null>('delete_entries', { ids }),
  /** Undo for delete_entries. Ids that aren't deleted are skipped. */
  restoreEntries: (ids: number[]) => call<null>('restore_entries', { ids }),
  /** New entries with today's values of each food. meal_id null keeps each entry's meal. */
  copyEntries: (a: { entry_ids: number[]; to_date: DiaryDate; to_meal_id: number | null }) =>
    call<Entry[]>('copy_entries', a),
  /** Days without entries can't be marked 'complete'. */
  setDayMark: (date: DiaryDate, mark: DayMark) => call<null>('set_day_mark', { date, mark }),
  suggestions: (a: { date: DiaryDate; meal_id: number }) => call<Suggestions>('suggestions', a),
  parseText: (text: string) => call<ParsedItem[]>('parse_text', { text }),

  // Meal slots
  mealSlots: () => call<MealSlot[]>('meal_slots'),
  /** The whole list in order, 1–10 slots. New ones have id 0. Removed ones keep their entries. */
  saveMealSlots: (slots: MealSlot[]) => call<MealSlot[]>('save_meal_slots', { slots }),

  // Foods
  /** Own foods only. Ranked by §4.11; an empty query lists by last use, then name. limit at most 200, default 50. */
  searchFoods: (a: { query: string; filter?: FoodFilter; limit?: number; offset?: number }) =>
    call<{ items: Food[]; total: number }>('search_foods', a),
  /**
   * The built-in table (BLS and USDA), both languages at once, without foods you already have.
   * Fine while typing. limit at most 50, default 8. An empty query gives nothing. In the browser
   * build the first call waits for the download, so show own foods without waiting for this.
   */
  searchTable: (a: { query: string; limit?: number; offset?: number }) =>
    call<{ items: TableHit[]; total: number }>('search_table', a),
  dataSources: () => call<DataSource[]>('data_sources'),
  food: (id: number) => call<Food>('food', { id }),
  checkFood: (food: FoodDraft) => call<FoodCheck>('check_food', { food }),
  saveFood: (food: FoodDraft, confirm: Confirm = []) => call<Food>('save_food', { food, confirm }),
  setFavourite: (id: number, favourite: boolean) => call<Food>('set_favourite', { id, favourite }),
  /** Hides it from lists. Entries stay. */
  archiveFood: (id: number) => call<null>('archive_food', { id }),
  restoreFood: (id: number) => call<Food>('restore_food', { id }),
  /** `format` is the scanner's name for the code type, such as 'UPC_E'. null when typed. */
  lookupCode: (code: string, format: string | null = null) => call<CodeResult>('lookup_code', { code, format }),
  /** Bundled package labels, available without internet or lookup consent. */
  searchCatalog: (query: string) => call<CatalogProduct[]>('search_catalog', { query }),
  /** Open Food Facts by name. Only on an explicit action, never while typing. */
  searchOnline: (query: string) => call<OnlineSearch>('search_online', { query }),

  // Recipes and saved meals
  recipe: (food_id: number) => call<Recipe>('recipe', { food_id }),
  previewRecipe: (recipe: RecipeDraft) => call<RecipePreview>('preview_recipe', { recipe }),
  saveRecipe: (recipe: RecipeDraft) => call<Recipe>('save_recipe', { recipe }),
  savedMeals: () => call<SavedMeal[]>('saved_meals'),
  /** Give `items`, or `entry_ids` to make one from the diary (quick adds are left out). */
  saveMeal: (a: { id: number | null; name: string } & ({ items: FoodAmount[] } | { entry_ids: number[] })) =>
    call<SavedMeal>('save_meal', a),
  deleteMeal: (id: number) => call<null>('delete_meal', { id }),
  logMeal: (a: { id: number; date: DiaryDate; meal_id: number }) => call<Entry[]>('log_meal', a),

  // Weight and body (saving needs consent)
  weights: (from: DiaryDate, to: DiaryDate) => call<WeightReport>('weights', { from, to }),
  /** One weigh-in a day: saving again replaces it. */
  saveWeight: (a: { date: DiaryDate; kg: number; confirm?: Confirm }) => call<WeightPoint>('save_weight', a),
  deleteWeight: (id: number) => call<null>('delete_weight', { id }),
  measurements: (from: DiaryDate, to: DiaryDate) => call<Measurement[]>('measurements', { from, to }),
  /** One of each kind a day: saving again replaces it. */
  saveMeasurement: (a: { date: DiaryDate; kind: MeasurementKind; cm: number }) =>
    call<Measurement>('save_measurement', a),
  deleteMeasurement: (id: number) => call<null>('delete_measurement', { id }),

  // Exercise and water
  activities: () => call<Activity[]>('activities'),
  saveExercise: (exercise: ExerciseDraft) => call<Exercise>('save_exercise', { exercise }),
  deleteExercise: (id: number) => call<null>('delete_exercise', { id }),
  addWater: (date: DiaryDate, ml: number) => call<null>('add_water', { date, ml }),
  deleteWater: (id: number) => call<null>('delete_water', { id }),

  // Plan (saving a profile needs consent)
  plan: () => call<PlanState>('plan'),
  /** weight_kg null uses the current trend weight. Saves nothing. Problems come back as warnings. */
  previewPlan: (a: { profile: Profile; weight_kg: number | null }) => call<PlanCalc>('preview_plan', a),
  /** Saves profile, the weigh-in if given, and the calculated target from today, in one step. */
  savePlan: (a: { profile: Profile; weight_kg: number | null; weekday_shift_kcal?: number[]; confirm?: Confirm }) =>
    call<PlanState>('save_plan', a),
  /** Keeps kcal, grams and % in step after one of them was edited. */
  balanceTarget: (a: {
    target: TargetDraft;
    field: 'kcal' | 'protein' | 'carbs' | 'fat';
    value: number;
    as: 'amount' | 'percent';
  }) => call<TargetBalance>('balance_target', a),
  /** A target set by hand, from today. Replaces one that already starts today. */
  saveTarget: (target: TargetDraft, confirm: Confirm = []) => call<PlanState>('save_target', { target, confirm }),
  /** Only while the state is 'due'. 'accept' starts the proposed target today. */
  answerCheckin: (decision: 'accept' | 'keep', confirm: Confirm = []) =>
    call<PlanState>('answer_checkin', { decision, confirm }),

  // Reports and data
  nutrients: (from: DiaryDate, to: DiaryDate) => call<NutrientRow[]>('nutrients', { from, to }),
  /** 'json' is one complete file that import_data reads. 'csv' is one file per kind of record. */
  exportData: (format: 'json' | 'csv') => call<ExportFile[]>('export_data', { format }),
  previewImport: (content: string) => call<ImportPreview>('preview_import', { content }),
  /** Replaces everything with the file's content. */
  importData: (content: string) => call<null>('import_data', { content }),
  /** Deletes every record, setting, cached lookup and backup. Clear localStorage afterwards. */
  deleteAllData: () => call<null>('delete_all_data', { confirm: 'delete all my data' }),
};

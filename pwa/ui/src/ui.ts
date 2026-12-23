// What floats above the page, openable from anywhere.
import type { DiaryDate, Food, FoodDraft, LogItem } from './api';
import { store } from './store';

/** The day on screen, so "Add food" adds to it. null outside Today: then it is today. */
export const viewedDay = store<DiaryDate | null>(null);

export interface AddRequest {
  scan?: boolean;
  meal_id?: number;
  /** Opens the amount of this food directly. */
  food?: Food;
}
export const adding = store<AddRequest | null>(null);
export const editingEntry = store<number | null>(null);

export interface FoodFormRequest {
  /** What to start from; `id` null makes a new food. */
  draft: FoodDraft;
  /** Shown above the form, such as where the values came from. */
  note?: string;
  labelSource?: string;
  onSaved?: (f: Food) => void;
}
export const foodForm = store<FoodFormRequest | null>(null);
export interface RecipeRequest {
  /** Opened from a diary meal, where saving can continue straight to the amount picker. */
  diary?: boolean;
  food_id: number | null;
  name?: string;
  /** Opens the optional AI ingredient review with this text, without sending it. */
  aiText?: string;
  onLog?: (items: LogItem[]) => Promise<boolean>;
  onSaved?: (f: Food) => void;
}
export const recipeForm = store<RecipeRequest | null>(null);
export const mealForm = store<{ id: number | null } | null>(null);
/** The scanner opened from Foods. Inside the add panel it is a step of the panel. */
export const scanning = store(false);
/** "Keep only my food diary" was chosen: the notice about stored data doesn't come back by itself. */
const DECLINED = 'diary-only';
const declinedStore = store(localStorage.getItem(DECLINED) === 'yes');
export const declined = {
  use: () => declinedStore.use(),
  set: (v: boolean) => {
    if (v) localStorage.setItem(DECLINED, 'yes');
    else localStorage.removeItem(DECLINED);
    declinedStore.set(v);
  },
};
export const showKeys = store(false);

/** What an edit of a food starts from. `source` never names the built-in table: that is the engine's to say. */
export const printedCode = (code: string) => code.replace(/^0(?=\d{13}$)/, '');
export const draftOf = (f: Food): FoodDraft => ({
  id: f.id,
  name: f.name,
  brand: f.brand,
  // The engine keeps 14 digits; packs print 13.
  code: f.code && printedCode(f.code),
  source: f.source === 'bls' || f.source === 'usda' ? 'manual' : f.source,
  verified: f.verified,
  prep: f.prep,
  basis: f.basis,
  measure: f.measure,
  serving_size: f.serving_size,
  serving_label: f.serving_label,
  density_g_per_ml: f.density_g_per_ml,
  portions: f.portions,
  carb_basis: f.carb_basis,
  nutrients: f.nutrients,
});

export const emptyDraft = (over: Partial<FoodDraft> = {}): FoodDraft => ({
  id: null,
  name: '',
  brand: null,
  code: null,
  source: 'manual',
  verified: false,
  prep: null,
  basis: 'per100',
  measure: 'g',
  serving_size: null,
  serving_label: null,
  density_g_per_ml: null,
  portions: [],
  carb_basis: 'eu',
  nutrients: {},
  ...over,
});

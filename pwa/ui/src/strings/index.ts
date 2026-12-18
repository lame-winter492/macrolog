// The language in use. `t` is a live binding: read it while rendering, never at module level.
import type { Activity, Entry, Exercise, Lang, MealSlot } from '../api';
import { setDateLanguage } from '../dates';
import { setWords } from '../format';
import { store } from '../store';
import type { Strings } from './en';

export type LanguagePref = 'system' | Lang;
const KEY = 'language';
/** Only the chosen language is downloaded. */
const load: Record<Lang, () => Promise<Strings>> = {
  de: () => import('./de').then((m) => m.de),
  en: () => import('./en').then((m) => m.en),
};

export let t: Strings;
const current = store<Lang>('en');
/** The root follows this, so a switch redraws everything without a reload. */
export const useLanguage = () => current.use();

export function languagePref(): LanguagePref {
  const v = localStorage.getItem(KEY);
  return v === 'de' || v === 'en' ? v : 'system';
}
/** The same rule is in index.html, which sets `lang` before anything is drawn. */
const fromSystem = (): Lang => ((navigator.languages?.[0] ?? navigator.language ?? '').toLowerCase().startsWith('de') ? 'de' : 'en');

let selection = 0;
export async function applyLanguage(pref: LanguagePref = languagePref()) {
  const request = ++selection;
  localStorage.setItem(KEY, pref);
  const lang = pref === 'system' ? fromSystem() : pref;
  const words = await load[lang]();
  if (request !== selection) return;
  t = words;
  setDateLanguage(t.locale);
  setWords(t.unit);
  document.documentElement.lang = lang; // api.ts sends it with every call
  current.set(lang);
}

/** Default meals are translated until they are renamed. */
export const mealName = (s: Pick<MealSlot, 'key' | 'name'>) => (s.key ? t.defaultMeals[s.key] : s.name);
export const entryName = (e: Pick<Entry, 'unnamed' | 'name'>) => (e.unnamed ? t.quickName : e.name);
export const activityName = (a: Pick<Activity, 'code' | 'name'>) => t.activities[a.code] ?? a.name;
export const exerciseName = (e: Pick<Exercise, 'activity_code' | 'name'>) =>
  (e.activity_code && t.activities[e.activity_code]) || e.name;

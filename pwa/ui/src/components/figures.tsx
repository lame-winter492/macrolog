// Every figure on screen goes through here, so hiding calories, macros or weight can't leave one
// behind. The text helpers return null when the figure is hidden; the components draw nothing.
import type { ComponentChildren } from 'preact';
import type { NutrientKey, Nutrients, Totals } from '../api';
import { getSettings, useSettings } from '../data';
import { energy, energyText, energyUnit, grams, gramsTotal, labelGrams, num, weightDelta, weightText } from '../format';
import { store } from '../store';
import { t } from '../strings';

/** "Show the numbers" on the plan screens. Off again when they are left. */
export const revealed = store(false);

export interface Hidden {
  calories: boolean;
  macros: boolean;
  weight: boolean;
}
export function useHidden(): Hidden {
  const s = useSettings();
  return { calories: s.hide_calories, macros: s.hide_macros, weight: s.hide_weight };
}
export const isHidden = (): Hidden => {
  const s = getSettings();
  return { calories: s.hide_calories, macros: s.hide_macros, weight: s.hide_weight };
};

// ---- text, for labels, tooltips and sentences ----
export const energyFig = (kcal: number | null) => (isHidden().calories || kcal === null ? null : energyText(kcal));
export const macroFig = (g: number | null) => (isHidden().macros || g === null ? null : `${grams(g)}\u00a0g`);
export const weightFig = (kg: number | null) => (isHidden().weight || kg === null ? null : weightText(kg));
export const weightDeltaFig = (kg: number) => (isHidden().weight ? null : weightDelta(kg));

/** "P 27.5 C 10 F 0.5" for tooltips and second lines. null when hidden. */
export function macroLine(n: Pick<Nutrients, 'protein_g' | 'carbs_g' | 'fat_g'>): string | null {
  if (isHidden().macros) return null;
  const s = t.macro.short;
  const f = (v: number | null) => (v === null ? t.common.none : grams(v));
  return `${s.protein}\u00a0${f(n.protein_g)}  ${s.carbs}\u00a0${f(n.carbs_g)}  ${s.fat}\u00a0${f(n.fat_g)}`;
}

// ---- drawn ----
/** Energy as a bare number, or with its unit. */
export function Kcal(props: { v: number | null; unit?: boolean }) {
  if (useHidden().calories) return null;
  if (props.v === null) return <Unknown />;
  return <>{props.unit ? energyText(props.v) : energy(props.v)}</>;
}
/** Grams of a macro. `total` rounds to whole grams. */
export function Grams(props: { v: number | null; total?: boolean; unit?: boolean }) {
  if (useHidden().macros) return null;
  if (props.v === null) return <Unknown />;
  return (
    <>
      {props.total ? gramsTotal(props.v) : grams(props.v)}
      {props.unit && '\u00a0g'}
    </>
  );
}
export function Weight(props: { kg: number | null }) {
  if (useHidden().weight) return null;
  return <>{props.kg === null ? t.common.none : weightText(props.kg)}</>;
}
/** "–", read out as "unknown". */
export function Unknown() {
  return (
    <>
      <span aria-hidden="true">{t.common.none}</span>
      <span class="sr">{t.common.unknown}</span>
    </>
  );
}
/** A sum where some entries didn't know the value: the figure, and how much of it is known. */
export function Partial(props: { total: Totals[keyof Totals]; children: ComponentChildren }) {
  const { known, of } = props.total;
  return (
    <>
      {props.children}
      {known < of && known > 0 && <span class="sr"> {t.today.partial(known, of)}</span>}
    </>
  );
}
/** Nutrients that go when macros are hidden. Salt, alcohol, vitamins and minerals stay. */
const MACRO_KEYS = new Set<NutrientKey>([
  'protein_g', 'carbs_g', 'sugars_g', 'added_sugars_g', 'fat_g', 'saturated_g', 'fibre_g', 'polyols_g', 'erythritol_g', 'organic_acids_g',
]);
export const nutrientHidden = (key: NutrientKey, h: Hidden) => (key === 'kcal' || key === 'kj' ? h.calories : h.macros && MACRO_KEYS.has(key));
export const nutrientUnit = (key: NutrientKey) => (/_mg/.test(key) ? 'mg' : /_ug/.test(key) ? 'µg' : 'g');
/** Any nutrient with its unit, as a label prints it. */
export function nutrientText(key: NutrientKey, v: number | null): string {
  if (v === null) return t.common.none;
  if (key === 'kcal') return energyText(v);
  if (key === 'kj') return `${num(v)}\u00a0kJ`;
  const unit = nutrientUnit(key);
  return `${unit === 'g' ? labelGrams(v) : num(v, v < 10 ? 1 : 0)}\u00a0${unit}`;
}

/** The plan shows its figures while it is edited or after "Show the numbers". Weight stays hidden. */
export function usePlanHidden(): Hidden {
  const h = useHidden();
  const open = revealed.use();
  return { calories: h.calories && !open, macros: h.macros && !open, weight: h.weight };
}

/** Keeps fields with figures in them closed while numbers are hidden, until they are asked for. */
export function Reveal(props: { when: boolean; children: ComponentChildren }) {
  const open = revealed.use();
  if (!props.when || open) return <>{props.children}</>;
  return (
    <div>
      <button type="button" class="btn" onClick={() => revealed.set(true)}>
        {t.common.showNumbers}
      </button>
    </div>
  );
}
export { energyUnit };

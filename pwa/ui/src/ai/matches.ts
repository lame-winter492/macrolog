import { api, type Food, type FoodDraft, type Unit } from '../api';
import { itemOf, type Item } from '../components/Items';
import type { AmountDraft } from '../components/AmountEditor';
import { emptyDraft } from '../ui';
import { aiWords } from './strings';
import type { ExtractedIngredient } from './extract';

// Only exact units/known synonyms may carry an amount into a food. Other units and
// unspecified counts need an explicit amount from the user; never convert AI amounts.
const aliases: Partial<Record<string, Unit>> = {
  g: 'g', gram: 'g', grams: 'g', gramm: 'g',
  kg: 'kg', kilogram: 'kg', kilograms: 'kg', kilogramm: 'kg',
  oz: 'oz', ounce: 'oz', ounces: 'oz', lb: 'lb', lbs: 'lb', pound: 'lb', pounds: 'lb',
  ml: 'ml', milliliter: 'ml', milliliters: 'ml', millilitres: 'ml',
  l: 'l', liter: 'l', liters: 'l', litre: 'l', litres: 'l',
  tsp: 'tsp', teaspoon: 'tsp', teaspoons: 'tsp', tl: 'tsp', teelöffel: 'tsp',
  tbsp: 'tbsp', tablespoon: 'tbsp', tablespoons: 'tbsp', el: 'tbsp', esslöffel: 'tbsp',
  fl_oz: 'fl_oz', 'fl oz': 'fl_oz', 'fluid ounce': 'fl_oz', 'fluid ounces': 'fl_oz',
  cup: 'cup', cups: 'cup', tasse: 'cup', tassen: 'cup',
  serving: 'serving', servings: 'serving',
};
const normal = (v: string) => v.trim().toLocaleLowerCase().replace(/\.$/, '');
const piece = (value: string) => ['stück', 'stueck', 'stk', 'piece', 'pieces', 'whole', 'count', 'ea', 'ei', 'eier', 'egg', 'eggs', 'eigelb', 'egg yolk', 'egg yolks', 'yolk', 'yolks'].includes(normal(value));

export function ingredientAmount(ingredient: ExtractedIngredient, food: Food): AmountDraft {
  const raw = ingredient.unit && normal(ingredient.unit);
  const unit = raw && Object.hasOwn(aliases, raw) ? aliases[raw] : undefined;
  if (unit && ingredient.amount !== null && food.units.includes(unit)) return { quantity: ingredient.amount, unit, portion_id: null };
  if ((raw || ingredient.amount !== null) && food.units.includes('portion')) {
    const portions = food.portions.filter((p) => normal(p.label) === raw || ((raw ? piece(raw) || /^(ei|egg|eigelb|yolk)\b/.test(raw) : /ei|egg|yolk/.test(food.name.toLowerCase())) && piece(p.label)));
    if (portions.length === 1) return { quantity: ingredient.amount, unit: 'portion', portion_id: portions[0].id };
  }
  if (ingredient.grams && food.units.includes('g')) return { quantity: ingredient.grams, unit: 'g', portion_id: null };
  // Select a real available unit so the amount editor can always be used.
  const fallback = food.units.includes(food.measure) ? food.measure : food.units[0];
  return { quantity: null, unit: fallback, portion_id: fallback === 'portion' ? food.portions[0]?.id ?? null : null };
}

const searchName = (value: string) => value.toLocaleLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();


function relevant(query: string, value: string) {
  const terms = searchName(query).split(' ').filter(Boolean);
  const names = searchName(value).split(' ');
  return terms.some((term) => names.some((name) => name === term || (term.length >= 4 && name.startsWith(term))));
}

export interface DraftSuggestion {
  food: FoodDraft;
  grams: number;
  estimated: boolean;
}

export type IngredientSuggestion = { item: Item; draft?: never } | { draft: DraftSuggestion; item?: never };

function queries(ingredient: ExtractedIngredient) {
  const name = ingredient.name.trim();
  const alternatives = [name, ingredient.search_name?.trim()];
  if (/nudel|pasta|spaghetti|penne/i.test(name) && /roh|ungekocht|trocken|dry|uncooked/i.test(name)) {
    alternatives.push('Nudeln trocken', 'Dry pasta');
  }
  return [...new Set(alternatives.filter((value): value is string => !!value))];
}

function gramsFor(ingredient: ExtractedIngredient): number | null {
  const q = ingredient.amount;
  const unit = ingredient.unit && normal(ingredient.unit);
  if (q && unit && Object.hasOwn(aliases, unit)) {
    if (aliases[unit] === 'g') return q;
    if (aliases[unit] === 'kg') return q * 1000;
  }
  return ingredient.grams && ingredient.grams > 0 ? ingredient.grams : null;
}

function estimatedDraft(ingredient: ExtractedIngredient): DraftSuggestion | null {
  const grams = gramsFor(ingredient);
  if (!grams || ingredient.kcal100 == null) return null;
  const x = aiWords();
  const nutrition = { kcal: ingredient.kcal100, protein_g: ingredient.protein100 ?? null, carbs_g: ingredient.carbs100 ?? null, fat_g: ingredient.fat100 ?? null };
  // If the model gave internally inconsistent macros, keep the energy and unknown macros.
  const macroEnergy = (nutrition.protein_g ?? 0) * 4 + (nutrition.carbs_g ?? 0) * 4 + (nutrition.fat_g ?? 0) * 9;
  const macroSum = (nutrition.protein_g ?? 0) + (nutrition.carbs_g ?? 0) + (nutrition.fat_g ?? 0);
  if (macroSum > 100 || Math.abs(macroEnergy - nutrition.kcal) > Math.max(25, nutrition.kcal * .15)) {
    nutrition.protein_g = nutrition.carbs_g = nutrition.fat_g = null;
  }
  return { food: emptyDraft({ name: ingredient.name + ' (' + x.estimate + ')', nutrients: nutrition }), grams, estimated: true };
}

/** Try the user's foods, table aliases and online products before the clearly marked AI fallback. */
export async function suggestIngredient(ingredient: ExtractedIngredient): Promise<IngredientSuggestion | null> {
  const terms = queries(ingredient);
  for (const query of terms) {
    const [own, table] = await Promise.allSettled([api.searchFoods({ query, limit: 6 }), api.searchTable({ query, limit: 6 })]);
    const candidates = [
      ...(own.status === 'fulfilled' ? own.value.items.map((food) => ({ food, matched: null })) : []),
      ...(table.status === 'fulfilled' ? table.value.items : []),
    ].filter(({ food }) => food.kind === 'food' && !food.archived);
    const target = searchName(query);
    const exact = candidates.find(({ food, matched }) => [food.name, food.alt_name, matched, [food.brand, food.name].filter(Boolean).join(' ')]
      .some((name) => name && searchName(name) === target));
    const selected = exact ?? candidates.find(({ food, matched }) => [food.name, food.alt_name, matched].some((value) => value && relevant(query, value)));
    if (selected) {
      const item = { ...itemOf(selected.food), draft: ingredientAmount(ingredient, selected.food) };
      if (item.draft.quantity !== null) return { item };
    }
  }
  const grams = gramsFor(ingredient);
  if (grams) {
    for (const query of terms.slice(0, 2)) {
      try {
        const products = await api.searchCatalog(query);
        const remote = products.length ? null : await api.searchOnline(query);
        const hit = products.find((entry) => relevant(query, entry.draft.name)) ?? (remote?.kind === 'results' ? remote.items.find((entry) => relevant(query, entry.draft.name)) : undefined);
        if (!hit) continue;
        if ('own_food_id' in hit && typeof hit.own_food_id === 'number') {
          const food = await api.food(hit.own_food_id);
          const item = { ...itemOf(food), draft: ingredientAmount(ingredient, food) };
          if (item.draft.quantity !== null) return { item };
        }
        if (hit.draft.basis === 'per100' && hit.draft.measure === 'g' && hit.draft.nutrients.kcal != null) {
          return { draft: { food: hit.draft, grams, estimated: false } };
        }
      } catch { /* The local or AI result remains available offline. */ }
    }
  }
  const draft = estimatedDraft(ingredient);
  return draft ? { draft } : null;
}

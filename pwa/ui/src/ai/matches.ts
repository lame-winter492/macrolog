import type { Food, Unit } from '../api';
import type { AmountDraft } from '../components/AmountEditor';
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

export function ingredientAmount(ingredient: ExtractedIngredient, food: Food): AmountDraft {
  const raw = ingredient.unit && normal(ingredient.unit);
  const unit = raw && Object.hasOwn(aliases, raw) ? aliases[raw] : undefined;
  if (unit && food.units.includes(unit)) return { quantity: ingredient.amount, unit, portion_id: null };
  if (raw && food.units.includes('portion')) {
    const portions = food.portions.filter((p) => normal(p.label) === raw);
    if (portions.length === 1) return { quantity: ingredient.amount, unit: 'portion', portion_id: portions[0].id };
  }
  // Select a real available unit so the amount editor can always be used.
  const fallback = food.units.includes(food.measure) ? food.measure : food.units[0];
  return { quantity: null, unit: fallback, portion_id: fallback === 'portion' ? food.portions[0]?.id ?? null : null };
}

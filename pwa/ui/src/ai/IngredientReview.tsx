import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { fail } from '../actions';
import { api, type Food, type LogItem } from '../api';
import { AmountFields, asAmount, unitOptions } from '../components/AmountEditor';
import { FoodRow, TableGroup, arrowThrough, asideOf } from '../components/FoodList';
import { NumberField, TextField } from '../components/Fields';
import { itemOf, itemAmounts, type Item } from '../components/Items';
import { useDebounced, useQuery } from '../data';
import { amountText, num } from '../format';
import { t } from '../strings';
import { foodForm } from '../ui';
import { CatalogGroup, OnlineGroup } from '../views/Online';
import type { ExtractedIngredient } from './extract';
import { Kcal, useHidden } from '../components/figures';
import { ingredientAmount, suggestIngredient, type DraftSuggestion } from './matches';
import { aiWords } from './strings';

interface ReviewRow {
  ingredient: ExtractedIngredient;
  item: Item | null;
  suggested: DraftSuggestion | null;
  displayAmount?: string;
  displayName?: string;
  status: 'pending' | 'skipped';
}
function confirmedAmount(item: Item) {
  const amount = asAmount(item.draft);
  if (!amount) return '';
  const label = amount.unit === 'portion'
    ? item.food.portions.find((p) => p.id === amount.portion_id)?.label ?? null
    : item.food.serving_label;
  return amountText(amount, label);
}

export interface RecipeSelection {
  name: string;
  weight: number | null;
}

function originalAmount(ingredient: ExtractedIngredient) {
  const unit = ingredient.unit && !['piece', 'pieces', 'egg', 'eggs', 'ei', 'eier', 'eigelb'].includes(ingredient.unit.toLowerCase()) ? ingredient.unit : '';
  return ingredient.amount === null ? '' : num(ingredient.amount, 3) + (unit ? ' ' + unit : '');
}

export function IngredientReview({ ingredients, onApply, onLog, onBack, saveDirect = false }: {
  ingredients: ExtractedIngredient[];
  onApply: (items: Item[], selection: RecipeSelection) => void | Promise<void>;
  saveDirect?: boolean;
  onLog?: (items: LogItem[]) => Promise<boolean>;
  onBack: () => void;
}) {
  const x = aiWords();
  const [rows, setRows] = useState<ReviewRow[]>(() => ingredients.map((ingredient) => ({ ingredient, item: null, suggested: null, status: 'pending' })));
  const body = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { if (body.current) body.current.scrollTop = 0; }, []);
  const [active, setActive] = useState(-1);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [name, setName] = useState('');
  const [weight, setWeight] = useState<number | null>(null);
  const [portion, setPortion] = useState<number | null>(100);
  const hidden = useHidden();
  const update = (index: number, patch: Partial<ReviewRow>) => setRows((before) => before.map((r, i) => i === index ? { ...r, ...patch } : r));
  useEffect(() => {
    let live = true;
    void Promise.allSettled(ingredients.map(suggestIngredient)).then((suggestions) => {
      if (!live) return;
      setRows((before) => before.map((row, i) => {
        const suggestion = suggestions[i].status === 'fulfilled' ? suggestions[i].value : null;
        return { ...row, item: suggestion?.item ?? null, suggested: suggestion?.draft ?? null };
      }));
      setLoading(false);
    });
    return () => { live = false; };
  }, [ingredients]);

  const valid = rows.flatMap((row, index) => {
    const item = row.item;
    const amount = item && asAmount(item.draft);
    return row.status !== 'skipped' && item && amount && amount.quantity <= 100_000 &&
      unitOptions(item.food).some((o) => o.unit === amount.unit && o.portion_id === amount.portion_id)
      ? [{ index, item }] : [];
  });
  const pendingFoods = rows.flatMap((row, index) => row.status !== 'skipped' && row.suggested &&
    row.suggested.grams > 0 && row.suggested.grams <= 100_000 && row.suggested.food.nutrients.kcal != null
    ? [{ index, candidate: row.suggested }] : []);
  const draft = { food_id: null, name: '', ingredients: itemAmounts(valid.map(({ item }) => item)), cooked_weight_g: null, servings: 1 };
  const key = draft.ingredients.length ? 'ai-preview:' + JSON.stringify(draft) : null;
  const preview = useQuery(key, () => api.previewRecipe(draft));
  const result = preview.key === key ? preview.data : undefined;
  const total = (result?.total.kcal ?? 0) + pendingFoods.reduce((sum, { candidate }) => sum + candidate.food.nutrients.kcal! * candidate.grams / 100, 0);
  const rawWeight = valid.length && result?.raw_weight_g == null ? null :
    (result?.raw_weight_g ?? 0) + pendingFoods.reduce((sum, { candidate }) => sum + candidate.grams, 0);
  const dishWeight = weight ?? (rawWeight && rawWeight > 0 ? Math.round(rawWeight) : null);
  const complete = !loading && (!valid.length || !!result) && valid.length + pendingFoods.length > 0 &&
    rows.every((row, index) => row.status === 'skipped' || valid.some((entry) => entry.index === index) || pendingFoods.some((entry) => entry.index === index));
  const ready = complete && !saving;
  const estimated = pendingFoods.some(({ candidate }) => candidate.estimated) || valid.some(({ item }) => item.food.name.includes('KI-Schätzung') || item.food.name.includes('AI estimate'));
  const materialize = async () => {
    const items = new Map(valid.map(({ index, item }) => [index, item]));
    for (const { index, candidate } of pendingFoods) {
      try {
        const food = await api.saveFood(candidate.food);
        const item = itemOf(food, { quantity: candidate.grams, unit: 'g', portion_id: null });
        items.set(index, item);
        update(index, { item, suggested: null });
      } catch (e) {
        // A label warning or duplicate requires ordinary food-form review.
        fail(e);
        foodForm.set({ draft: candidate.food, note: x.checkEstimate, onSaved: (food) => {
          update(index, { item: itemOf(food, { quantity: candidate.grams, unit: 'g', portion_id: null }), suggested: null });
        }});
        return null;
      }
    }
    return [...items.entries()].sort(([a], [b]) => a - b).map(([, item]) => item);
  };
  const apply = async (log: boolean) => {
    if (!ready) return;
    setSaving(true);
    try {
      if (log && onLog && dishWeight && portion) {
        const ratio = portion / dishWeight;
        const macro = (key: 'protein_g' | 'carbs_g' | 'fat_g') => {
          const base = valid.length ? result?.total[key] : 0;
          if (base == null || pendingFoods.some(({ candidate }) => candidate.food.nutrients[key] == null)) return null;
          return (base + pendingFoods.reduce((sum, { candidate }) => sum + candidate.food.nutrients[key]! * candidate.grams / 100, 0)) * ratio;
        };
        await onLog([{ quick: { name: (name.trim() || x.recipeNameFallback) + (estimated ? ' (' + x.estimate + ')' : ''), kcal: total * ratio,
          protein_g: macro('protein_g'), carbs_g: macro('carbs_g'), fat_g: macro('fat_g') } }]);
      } else {
        const items = await materialize();
        if (items) await onApply(items, { name: name.trim(), weight: dishWeight });
      }
    } catch (e) { fail(e); }
    finally { setSaving(false); }
  };
  return (
    <>
      <div class="sheet-body ai-workflow stack" ref={body}>
        <div class="ai-total">
          <h3 class="t-head">{x.review}</h3>
          <span class="hint">{loading ? x.matching : x.reviewHint}</span>
        </div>
        <TextField label={saveDirect ? x.recipeName : t.recipeForm.name} value={name} onChange={setName} placeholder={x.recipeExample} />
        {preview.error && <p class="ai-error" role="alert">{t.error.code[preview.error.code]} <button class="text-btn" type="button" onClick={preview.retry}>{t.common.tryAgain}</button></p>}
        <ol class="ai-review-list" aria-busy={loading}>
          {rows.map((row, i) => {
            const position = valid.findIndex((entry) => entry.index === i);
            const candidate = row.suggested;
            const kcal = row.status === 'skipped' ? null : position >= 0 ? result?.ingredients[position]?.nutrients.kcal :
              candidate && candidate.food.nutrients.kcal != null ? candidate.food.nutrients.kcal * candidate.grams / 100 : null;
            const selected = row.item;
            const amount = row.displayAmount ?? originalAmount(row.ingredient);
            return (
              <li class="ai-review-row" key={i}>
                <button type="button" class="ai-ingredient-trigger" aria-expanded={active === i} disabled={loading || saving}
                  onClick={() => { if (row.status === 'skipped') update(i, { status: 'pending' }); setActive(active === i ? -1 : i); }}>
                  <span class="ai-ingredient-label">
                    <strong>{amount}{amount && ' '}{row.displayName ?? row.ingredient.name}</strong>
                    <span class="hint">{row.status === 'skipped' ? x.skipped : selected ? selected.food.name + ' · ' + (confirmedAmount(selected) || x.unknown) :
                      candidate ? candidate.food.name + ' · ' + num(candidate.grams, 1) + ' g' + (candidate.estimated ? ' · ' + x.estimate : ' · ' + (candidate.food.brand ?? x.database)) :
                      loading ? x.matching : x.needsReview}</span>
                  </span>
                  {!hidden.calories && <span class="ai-ingredient-energy">{candidate?.estimated && '≈ '}<Kcal v={kcal ?? null} unit /></span>}
                  <span class="ai-ingredient-edit">{row.status === 'skipped' ? x.undo : t.common.edit}</span>
                </button>
                {row.status !== 'skipped' && active === i && (
                  candidate ? <div class="ai-match stack-s">
                    <NumberField label={t.today.amount} unit="g" value={candidate.grams} min={0.1} onChange={(grams) => update(i, { suggested: { ...candidate, grams: grams ?? 0 }, displayAmount: grams ? num(grams, 1) + ' g' : '' })} />
                    <button class="btn" type="button" onClick={() => foodForm.set({ draft: candidate.food, note: x.checkEstimate, onSaved: (food) => {
                      update(i, { suggested: null, item: itemOf(food, { quantity: candidate.grams, unit: 'g', portion_id: null }) }); setActive(-1);
                    }})}>{x.editNutrition}</button>
                    <button class="btn quiet" type="button" onClick={() => update(i, { suggested: null })}>{x.match}</button>
                    <button class="btn quiet" type="button" onClick={() => { update(i, { status: 'skipped' }); setActive(-1); }}>{x.skip}</button>
                  </div> : <Match key={i} row={row} onItem={(item) => update(i, { item, suggested: null, ...(item ? { displayAmount: confirmedAmount(item), displayName: item.food.id !== row.item?.food.id ? item.food.name : row.displayName } : {}) })} onConfirm={() => setActive(-1)}
                    onSkip={() => { update(i, { status: 'skipped' }); setActive(-1); }} />
                )}
              </li>
            );
          })}
        </ol>
        <section class="ai-recipe-total stack-s">
          <NumberField label={x.dishWeight} unit="g" value={dishWeight} min={1} max={100_000} onChange={setWeight} hint={x.weightHint} />
          {!hidden.calories && <div class="ai-stat-pair">
            <div><span class="hint">{x.totalEnergy}{!complete && ' · ' + x.partial}</span><strong>{estimated && '≈ '}<Kcal v={!loading && (result || pendingFoods.length) ? total : null} unit /></strong></div>
            <div><span class="hint">{x.per100}</span><strong>{estimated && '≈ '}<Kcal v={complete && dishWeight ? total * 100 / dishWeight : null} unit /></strong></div>
          </div>}
          {estimated && <p class="hint">{x.estimateHint}</p>}
          {onLog && <NumberField label={x.portion} unit="g" value={portion} min={1} max={100_000} onChange={setPortion} />}
        </section>
      </div>
      <footer class="sheet-foot ai-workflow-foot">
        <button type="button" class={onLog ? 'btn' : 'btn primary'} disabled={!ready || (saveDirect && !name.trim())} onClick={() => void apply(false)}>{saveDirect ? x.saveRecipe : x.add}</button>
        {onLog && <button type="button" class="btn primary" disabled={!ready || !dishWeight || !portion || portion <= 0} onClick={() => void apply(true)}>{x.logPortion}</button>}
        <button type="button" class="btn quiet" disabled={saving} onClick={onBack}>{t.common.back}</button>
      </footer>
    </>
  );
}

function Match({ row, onItem, onConfirm, onSkip }: { row: ReviewRow; onItem: (item: Item | null) => void; onConfirm: () => void; onSkip: () => void }) {
  const x = aiWords();
  const [text, setText] = useState(row.ingredient.name);
  const { item } = row;
  const query = useDebounced(text.trim(), 120);
  const searchKey = !item && query ? `ai-own:${query}` : null;
  const own = useQuery(searchKey, () => api.searchFoods({ query, limit: 12 }));
  const ownHits = searchKey && own.key === searchKey ? own.data : undefined;
  const choose = (food: Food) => onItem({
    ...itemOf(food),
    draft: ingredientAmount(row.ingredient, food),
  });
  const amount = item && asAmount(item.draft);
  const valid = amount && item && Number.isFinite(amount.quantity) && amount.quantity <= 100_000 &&
    unitOptions(item.food).some((o) => o.unit === amount.unit && o.portion_id === amount.portion_id);
  return (
    <div class="ai-match stack-s">
      {item ? (
        <>
          <div class="ai-review-summary">
            <div>
              <strong>{item.food.name}</strong>
              <p class="hint">{asideOf(item.food)}</p>
            </div>
            <button type="button" class="btn quiet" onClick={() => onItem(null)}>{x.match}</button>
          </div>
          <AmountFields food={item.food} value={item.draft} onChange={(draft) => onItem({ ...item, draft })} />
          {!valid && <p class="hint">{x.amountRequired}</p>}
        </>
      ) : (
        <div class="stack-s" onKeyDown={arrowThrough}>
          <TextField label={x.search} value={text} search onChange={setText} />
          {query && query === text.trim() && (
            <>
              {ownHits && ownHits.items.length > 0 && (
                <section class="group">
                  <h3 class="group-head">{t.add.yours}</h3>
                  <ul class="food-list">{ownHits.items.map((food) => <FoodRow key={food.id} food={food} onOpen={() => choose(food)} />)}</ul>
                </section>
              )}
              {ownHits && !ownHits.items.length && <p class="hint">{x.noMatch}</p>}
              {own.error && <p class="hint" role="status">{t.error.code[own.error.code]} <button type="button" class="text-btn" onClick={own.retry}>{t.common.tryAgain}</button></p>}
              <TableGroup key={query} query={query} render={(h) => <FoodRow key={h.food.id} food={h.food} matched={h.matched} onOpen={() => choose(h.food)} />} />
              <CatalogGroup query={query} onFood={choose} /><ul class="action-list"><OnlineGroup key={query} query={query} onFood={choose} /></ul>
            </>
          )}
        </div>
      )}
      <div class="actions">
        <button type="button" class="btn primary" disabled={!valid} onClick={onConfirm}>{x.confirm}</button>
        <button type="button" class="btn quiet" onClick={onSkip}>{x.skip}</button>
      </div>
    </div>
  );
}

import { useEffect, useState } from 'preact/hooks';
import { api, type Food } from '../api';
import { AmountFields, asAmount, unitOptions } from '../components/AmountEditor';
import { FoodRow, TableGroup, arrowThrough, asideOf } from '../components/FoodList';
import { TextField } from '../components/Fields';
import { itemOf, itemAmounts, type Item } from '../components/Items';
import { useDebounced, useQuery } from '../data';
import { amountText } from '../format';
import { t } from '../strings';
import { OnlineGroup } from '../views/Online';
import type { ExtractedIngredient } from './extract';
import { Kcal, useHidden } from '../components/figures';
import { ingredientAmount, suggestIngredient } from './matches';
import { aiWords } from './strings';

interface ReviewRow {
  ingredient: ExtractedIngredient;
  item: Item | null;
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

export function IngredientReview({ ingredients, onApply, onBack }: {
  ingredients: ExtractedIngredient[];
  onApply: (items: Item[]) => void;
  onBack: () => void;
}) {
  const x = aiWords();
  const [rows, setRows] = useState<ReviewRow[]>(() => ingredients.map((ingredient) => ({ ingredient, item: null, status: 'pending' })));
  const [active, setActive] = useState(-1);
  const [loading, setLoading] = useState(true);
  const hidden = useHidden();
  const update = (index: number, patch: Partial<ReviewRow>) => setRows((before) => before.map((r, i) => i === index ? { ...r, ...patch } : r));
  useEffect(() => {
    let live = true;
    void Promise.all(ingredients.map(suggestIngredient)).then((items) => {
      if (!live) return;
      setRows((before) => before.map((row, i) => ({ ...row, item: items[i] })));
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
  const draft = { food_id: null, name: '', ingredients: itemAmounts(valid.map(({ item }) => item)), cooked_weight_g: null, servings: 1 };
  const key = draft.ingredients.length ? 'ai-preview:' + JSON.stringify(draft) : null;
  const preview = useQuery(key, () => api.previewRecipe(draft));
  const result = preview.key === key ? preview.data : undefined;
  const ready = !loading && !!result && valid.length > 0 && rows.every((row, index) =>
    row.status === 'skipped' || valid.some((entry) => entry.index === index));
  return (
    <>
      <div class="sheet-body ai-workflow stack">
        <div class="ai-total">
          <h3 class="t-head">{x.review}</h3>
          {!hidden.calories && <strong class="t-large"><Kcal v={result?.total.kcal ?? null} unit /> {result && valid.length < rows.filter((row) => row.status !== 'skipped').length && <small class="hint">{x.partial}</small>}</strong>}
          <span class="hint">{loading ? x.matching : x.reviewHint}</span>
        </div>
        {preview.error && <p class="ai-error" role="alert">{t.error.code[preview.error.code]} <button class="text-btn" type="button" onClick={preview.retry}>{t.common.tryAgain}</button></p>}
        <ol class="ai-review-list" aria-busy={loading}>
          {rows.map((row, i) => {
            const position = valid.findIndex((entry) => entry.index === i);
            const kcal = position >= 0 ? result?.ingredients[position]?.nutrients.kcal : undefined;
            const selected = row.item;
            return (
              <li class="ai-review-row" key={i}>
                <button type="button" class="ai-ingredient-trigger" aria-expanded={active === i} disabled={loading}
                  onClick={() => { if (row.status === 'skipped') update(i, { status: 'pending' }); setActive(active === i ? -1 : i); }}>
                  <span class="ai-ingredient-label">
                    <strong>{row.ingredient.name}</strong>
                    <span class="hint">{row.status === 'skipped' ? x.skipped : selected ? selected.food.name + ' · ' + (confirmedAmount(selected) || x.unknown) : loading ? x.matching : x.needsReview}</span>
                  </span>
                  {!hidden.calories && <span class="ai-ingredient-energy"><Kcal v={kcal ?? null} unit /></span>}
                  <span class="ai-ingredient-edit">{row.status === 'skipped' ? x.undo : t.common.edit}</span>
                </button>
                {row.status !== 'skipped' && active === i && (
                  <Match key={i} row={row} onItem={(item) => update(i, { item })} onConfirm={() => setActive(-1)}
                    onSkip={() => { update(i, { status: 'skipped' }); setActive(-1); }} />
                )}
              </li>
            );
          })}
        </ol>
      </div>
      <footer class="sheet-foot ai-workflow-foot">
        <button type="button" class="btn" onClick={onBack}>{t.common.back}</button>
        <button type="button" class="btn primary" disabled={!ready} onClick={() => onApply(valid.map(({ item }) => item))}>{x.add}</button>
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
              <ul class="action-list"><OnlineGroup key={query} query={query} onFood={choose} /></ul>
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

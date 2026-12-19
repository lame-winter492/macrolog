import { useState } from 'preact/hooks';
import { api, type Food } from '../api';
import { AmountFields, asAmount, unitOptions } from '../components/AmountEditor';
import { FoodRow, TableGroup, arrowThrough, asideOf } from '../components/FoodList';
import { TextField } from '../components/Fields';
import { itemOf, type Item } from '../components/Items';
import { useDebounced, useQuery } from '../data';
import { amountText, num } from '../format';
import { t } from '../strings';
import { OnlineGroup } from '../views/Online';
import type { ExtractedIngredient } from './extract';
import { ingredientAmount } from './matches';
import { aiWords } from './strings';

interface ReviewRow {
  ingredient: ExtractedIngredient;
  item: Item | null;
  status: 'pending' | 'confirmed' | 'skipped';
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
  const [active, setActive] = useState(0);
  const update = (index: number, patch: Partial<ReviewRow>) => setRows((before) => before.map((r, i) => i === index ? { ...r, ...patch } : r));
  const resolve = (index: number, status: 'confirmed' | 'skipped') => {
    update(index, { status });
    const next = rows.findIndex((r, i) => i > index && r.status === 'pending');
    setActive(next >= 0 ? next : rows.findIndex((r, i) => i !== index && r.status === 'pending'));
  };
  const confirmed = rows.flatMap((r) => r.status === 'confirmed' && r.item ? [r.item] : []);
  const remaining = rows.some((r) => r.status === 'pending');
  return (
    <>
      <div class="sheet-body ai-workflow stack">
        <h3 class="t-head">{x.review}</h3>
        <p class="hint">{x.reviewHint} {x.nutrition}</p>
        <ol class="ai-review-list">
          {rows.map((row, i) => (
            <li class="ai-review-row" key={i}>
              <div class="ai-review-summary">
                <div>
                  <strong>{row.ingredient.name}</strong>
                  <p class="hint">{x.original} · {row.ingredient.amount === null ? x.unknown : num(row.ingredient.amount, 3)} {row.ingredient.unit ?? x.noUnit}</p>
                  {row.status === 'confirmed' && row.item && <p class="hint">{x.confirmed} · {row.item.food.name} · {confirmedAmount(row.item)}</p>}
                  {row.status === 'skipped' && <p class="hint">{x.skipped}</p>}
                </div>
                {row.status !== 'pending'
                  ? <button type="button" class="btn quiet" onClick={() => { update(i, { status: 'pending' }); setActive(i); }}>{x.undo}</button>
                  : active !== i && <button type="button" class="btn" onClick={() => setActive(i)}>{x.review}</button>}
              </div>
              {row.status === 'pending' && active === i && (
                <Match key={i} row={row} onItem={(item) => update(i, { item })} onConfirm={() => resolve(i, 'confirmed')} onSkip={() => resolve(i, 'skipped')} />
              )}
            </li>
          ))}
        </ol>
      </div>
      <footer class="sheet-foot ai-workflow-foot">
        <button type="button" class="btn" onClick={onBack}>{x.back}</button>
        <button type="button" class="btn primary" disabled={remaining || !confirmed.length} onClick={() => onApply(confirmed)}>{x.add}</button>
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

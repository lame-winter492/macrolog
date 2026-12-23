// A list of foods with amounts that is put together by hand: the ingredients of a recipe, the
// foods of a saved meal.
import { useEffect, useRef, useState } from 'preact/hooks';
import { api, type Amount, type Food, type RecipeDraft } from '../api';
import { useDebounced, useQuery } from '../data';
import { nativeMobile } from '../native-mobile';
import { t } from '../strings';
import { AmountFields, asAmount, startAmount, type AmountDraft } from './AmountEditor';
import { TextField } from './Fields';
import { FoodRow, TableGroup, arrowThrough, useOwnFoods } from './FoodList';
import { energyFig } from './figures';
import { Icon } from './Icon';

export interface Item {
  key: number;
  food: Food;
  draft: AmountDraft;
}
let nextKey = 0;
export const itemOf = (food: Food, amount?: Amount): Item => ({
  key: ++nextKey,
  food,
  // A table food that was never used has no amount of its own yet.
  draft: amount ?? (food.saved ? startAmount(food) : { quantity: null, unit: food.measure, portion_id: null }),
});
export const loadItems = (list: { food_id: number; amount: Amount }[]) =>
  Promise.all(list.map(async (i) => itemOf(await api.food(i.food_id), i.amount)));
export const itemAmounts = (items: Item[]) =>
  items.flatMap((i) => {
    const amount = asAmount(i.draft);
    return amount ? [{ food_id: i.food.id, amount }] : [];
  });

/** Adds up what is entered so far. Keeps the last answer while the next one is on its way. */
export function useSum(draft: RecipeDraft) {
  const settled = useDebounced(JSON.stringify(draft), 100);
  const has = (JSON.parse(settled) as RecipeDraft).ingredients.length > 0;
  const q = useQuery(has ? `sum:${settled}` : null, () => api.previewRecipe(JSON.parse(settled) as RecipeDraft));
  return { data: has ? q.data : undefined, error: has ? q.error : null };
}

export function Items(props: {
  items: Item[];
  onChange: (items: Item[]) => void;
  searchLabel: string;
  empty: string;
  /** kcal of each item that has an amount, in order. */
  kcal: (number | undefined)[];
  tried: boolean;
  error?: string | false;
}) {
  const { items, onChange } = props;
  const [text, setText] = useState('');
  const [fresh, setFresh] = useState<number | null>(null);
  const [say, setSay] = useState('');
  const query = useDebounced(text.trim(), 60);
  const own = useOwnFoods(query);
  const box = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);

  const pick = (f: Food) => {
    const item = itemOf(f);
    onChange([...items, item]);
    setText('');
    setFresh(item.key);
  };
  const set = (key: number, draft: AmountDraft) => onChange(items.map((i) => (i.key === key ? { ...i, draft } : i)));
  const move = (from: number, to: number) => {
    if (to < 0 || to >= items.length || to === from) return;
    const next = [...items];
    next.splice(to, 0, ...next.splice(from, 1));
    onChange(next);
    setSay(t.recipeForm.moved(items[from].food.name, to + 1, items.length));
  };
  const latest = useRef({ items, move });
  latest.current = { items, move };

  // Dragging by the handle: the row changes place as soon as the pointer is over another one.
  const drag = (key: number) => (e: PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const row = (e.currentTarget as HTMLElement).closest('li')!;
    row.classList.add('dragged');
    const onMove = (ev: PointerEvent) => {
      const rows = [...list.current!.children];
      const to = rows.findIndex((r) => {
        const b = r.getBoundingClientRect();
        return ev.clientY >= b.top && ev.clientY < b.bottom;
      });
      if (to >= 0) latest.current.move(latest.current.items.findIndex((i) => i.key === key), to);
    };
    const stop = () => {
      row.classList.remove('dragged');
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', stop);
      window.removeEventListener('pointercancel', stop);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', stop);
    window.addEventListener('pointercancel', stop);
  };

  useEffect(() => {
    if (fresh === null) return;
    const input = list.current?.querySelector<HTMLInputElement>(`[data-item="${fresh}"] input`);
    if (nativeMobile) {
      input?.scrollIntoView({ block: 'nearest' });
      return;
    }
    input?.focus();
    input?.select();
  }, [fresh]);

  let nth = -1;
  return (
    <div class="items" ref={box}>
      {items.length > 0 ? (
        <ul ref={list}>
          {items.map((i, at) => {
            const ok = asAmount(i.draft) !== null;
            if (ok) nth++;
            const kcal = ok ? props.kcal[nth] : undefined;
            return (
              <li key={i.key} data-item={i.key}>
                <button
                  type="button"
                  class="grip"
                  aria-label={t.recipeForm.move(i.food.name)}
                  onPointerDown={drag(i.key)}
                  onKeyDown={(e) => {
                    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
                    e.preventDefault();
                    const el = e.currentTarget;
                    move(at, at + (e.key === 'ArrowUp' ? -1 : 1));
                    requestAnimationFrame(() => el.focus());
                  }}
                >
                  <Icon name="line.3.horizontal" size={15} />
                </button>

                <span class="name" lang={i.food.name_lang ?? undefined}>
                  {i.food.name}
                </span>
                <AmountFields
                  food={i.food}
                  value={i.draft}
                  onChange={(d) => set(i.key, d)}
                  label={t.recipeForm.amountOf(i.food.name)}
                  quiet
                  error={props.tried && !ok && t.error.field.required}
                  onEnter={() => box.current?.querySelector<HTMLElement>('[data-search]')?.focus()}
                />
                <span class="num kcal">{kcal !== undefined && energyFig(kcal)}</span>
                <button type="button" class="ib small" aria-label={t.common.removeNamed(i.food.name)} onClick={() => onChange(items.filter((x) => x.key !== i.key))}>
                  <Icon name="xmark" size={13} />
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <p class="group-note ink-3">{props.empty}</p>
      )}
      <p class="sr" role="status">
        {say}
      </p>
      <div class="item-search" onKeyDown={arrowThrough}>
        <TextField
          label={props.searchLabel}
          value={text}
          onChange={setText}
          search
          error={props.error}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return;
            e.preventDefault();
            if (text.trim() === query) box.current?.querySelector<HTMLElement>('.item-search .food-row .open')?.click();
          }}
        />
        {query && text.trim() === query && (
          <div class="item-results">
            {own.current && (own.data?.items.length ?? 0) > 0 && (
              <section class="group">
                <h3 class="group-head">{t.add.yours}</h3>
                <ul class="food-list">
                  {own.data!.items.slice(0, 8).map((f) => (
                    <FoodRow key={f.id} food={f} onOpen={() => pick(f)} />
                  ))}
                </ul>
              </section>
            )}
            <TableGroup query={query} empty={own.current && own.data && !own.data.items.length ? t.foods.noMatch(query) : undefined} render={(h) => <FoodRow key={h.food.id} food={h.food} matched={h.matched} onOpen={() => pick(h.food)} />} />
          </div>
        )}
      </div>
    </div>
  );
}

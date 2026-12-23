// Foods in lists: one row per food, and the search with its two groups, your own foods first and
// the built-in table below. Used by Add food, Foods, recipes and saved meals.
import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { api, type EnergyShare, type Food, type FoodFilter, type TableHit } from '../api';
import { useDebounced, useQuery } from '../data';
import { amountText } from '../format';
import { t } from '../strings';
import { energyFig } from './figures';
import { Icon } from './Icon';

/** "100 g", "100 ml" or "serving": what a food's values are for. */
export const basisText = (f: Pick<Food, 'basis' | 'measure' | 'serving_label'>) =>
  f.basis === 'per100' ? `100\u00a0${f.measure}` : (f.serving_label ?? t.foods.serving);
/** "250 g, 158 kcal": the amount + would log. */
export const suggestedLine = (f: Food) =>
  [amountText(f.suggested.amount, f.suggested.amount_label), energyFig(f.suggested.nutrients.kcal)].filter(Boolean).join(', ');
/** "per 100 g, 58 kcal" */
export const perLine = (f: Food, matched: string | null = null) => t.add.tableLine(matched, basisText(f), energyFig(f.nutrients.kcal));

export function Row(props: {
  share: EnergyShare;
  kcal: number;
  name: string;
  lang?: string | null;
  aside?: string | null;
  second?: ComponentChildren;
  current?: boolean;
  href?: string;
  onOpen?: () => void;
  openLabel?: string;
  onAdd?: () => void;
  addLabel?: string;
  end?: ComponentChildren;
}) {
  const inner = (
    <>

      <span class="text">
        <span class="name" lang={props.lang ?? undefined} title={props.name.length > 48 ? props.name : undefined}>
          {props.name}
          {props.aside && <span class="brand-name"> {props.aside}</span>}
        </span>
        {props.second && <span class="second">{props.second}</span>}
      </span>
      {props.end}
    </>
  );
  return (
    <li class={props.current ? 'food-row current' : 'food-row'}>
      {props.href ? (
        <a class="open" href={props.href} aria-current={props.current ? 'true' : undefined}>
          {inner}
        </a>
      ) : (
        <button type="button" class="open" onClick={props.onOpen}>
          {inner}
          {props.openLabel && <span class="sr">. {props.openLabel}</span>}
        </button>
      )}
      {props.onAdd && (
        <button type="button" class="ib" aria-label={props.addLabel} onClick={props.onAdd}>
          <Icon name="plus" size={16} />
        </button>
      )}
    </li>
  );
}

export const prepText = (f: Pick<Food, 'prep'>) => (f.prep ? t.foods[f.prep] : null);
export const asideOf = (f: Food) => [prepText(f), f.kind === 'recipe' ? t.foods.recipe : f.brand].filter(Boolean).join(', ') || null;

/** A food that can be logged. Table foods always ask for an amount first. */
export function FoodRow(props: { food: Food; matched?: string | null; onOpen: () => void; onAdd?: () => void }) {
  const f = props.food;
  return (
    <Row
      share={f.share}
      kcal={f.nutrients.kcal}
      name={f.name}
      lang={f.name_lang}
      aside={asideOf(f)}
      second={f.saved ? suggestedLine(f) : perLine(f, props.matched)}
      onOpen={props.onOpen}
      onAdd={f.saved ? props.onAdd : props.onAdd && props.onOpen}
      addLabel={
        f.saved ? t.add.logNow(f.name, amountText(f.suggested.amount, f.suggested.amount_label)) : t.add.choose(f.name)
      }
    />
  );
}

const OWN_STEP = 30;
const TABLE_STEP = 8;

/** Own foods for a query. Enough rows for a screen, more on request. */
export function useOwnFoods(query: string, filter: FoodFilter = 'all') {
  const [limit, setLimit] = useState(OWN_STEP);
  useEffect(() => setLimit(OWN_STEP), [query, filter]);
  const key = `foods:${filter}:${limit}:${query}`;
  const q = useQuery(key, () => api.searchFoods({ query, filter, limit }));
  const more = q.data && q.data.total > q.data.items.length && limit < 200 ? () => setLimit((n) => Math.min(200, n + 60)) : undefined;
  return { ...q, more, current: q.key === key };
}

/** The "Food table" group. It answers on its own, so it never holds up the group above it. */
export function TableGroup(props: { query: string; empty?: string; render: (h: TableHit) => ComponentChildren }) {
  const query = useDebounced(props.query.trim(), 120);
  const [limit, setLimit] = useState(TABLE_STEP);
  useEffect(() => setLimit(TABLE_STEP), [query]);
  const key = query ? `table:${limit}:${query}` : null;
  const q = useQuery(key, () => api.searchTable({ query, limit }));
  if (!query || query !== props.query.trim() || q.key !== key) return null;
  const hits = q.data?.items ?? [];
  if (q.error)
    return (
      <section class="group" aria-label={t.add.table}>
        <p class="group-note" role="status">
          {q.error.code === 'table_unavailable' ? t.add.tableFailed : t.error.code[q.error.code]}.{' '}
          <button type="button" class="text-btn" onClick={q.retry}>
            {t.common.tryAgain}
          </button>
        </p>
      </section>
    );
  if (!q.data || (!hits.length && q.slow))
    return q.slow ? (
      <p class="group-note ink-3" role="status">
        {t.add.tableLoading}
      </p>
    ) : null;
  if (!hits.length) return props.empty ? <p class="group-note ink-3" role="status">{props.empty}</p> : null;
  return (
    <section class="group">
      <h3 class="group-head">{t.add.table}</h3>
      <ul class="food-list">{hits.map(props.render)}</ul>
      {q.data.total > hits.length && limit < 50 && (
        <button type="button" class="more-btn text-btn" onClick={() => setLimit((n) => Math.min(50, n + 16))}>
          {t.add.more}
        </button>
      )}
    </section>
  );
}

/** Arrow keys go from the search field into the list and through it. */
export function arrowThrough(e: KeyboardEvent) {
  if ((e.key !== 'ArrowDown' && e.key !== 'ArrowUp') || e.altKey || e.ctrlKey || e.metaKey) return;
  const box = e.currentTarget as HTMLElement;
  const el = e.target as HTMLElement;
  const field = box.querySelector<HTMLElement>('[data-search]');
  const rows = [...box.querySelectorAll<HTMLElement>('.food-row .open')];
  const at = rows.indexOf(el);
  if (el !== field && at < 0) return;
  e.preventDefault();
  const to = at + (e.key === 'ArrowDown' ? 1 : -1);
  if (to < 0) field?.focus();
  else rows[Math.min(to, rows.length - 1)]?.focus();
}

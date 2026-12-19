// Open Food Facts: search by name, and what to say when a lookup can't run. Only ever on a press.
import { useEffect, useRef, useState } from 'preact/hooks';
import { fail } from '../actions';
import { api, type Food, type OnlineProblem, type OnlineSearch } from '../api';
import { Row } from '../components/FoodList';
import { energyFig } from '../components/figures';
import { Icon } from '../components/Icon';
import { updateSettings, useQuery } from '../data';
import { t, useLanguage } from '../strings';
import { foodForm } from '../ui';

/** Consent, no connection, or a pause, with the one thing to do about it. */
export function Problem(props: { problem: OnlineProblem; what: 'code' | 'search'; retry: () => void; onNotNow: () => void }) {
  const { problem, retry } = props;
  const r = t.scan.result;
  const [left, setLeft] = useState(problem.kind === 'rate_limited' ? problem.retry_after_s : 0);
  useEffect(() => {
    if (problem.kind !== 'rate_limited') return;
    setLeft(problem.retry_after_s);
    const timer = setInterval(() => setLeft((s) => Math.max(0, s - 1)), 1000);
    return () => clearInterval(timer);
  }, [problem]);
  const allow = async () => {
    try {
      await updateSettings({ online_lookup: true });
      retry();
    } catch (e) {
      fail(e);
    }
  };
  if (problem.kind === 'lookup_off')
    return (
      <>
        <p>{props.what === 'code' ? r.lookup_off : r.search_off}</p>
        <div class="actions">
          <button type="button" class="btn primary" onClick={() => void allow()}>
            {t.scan.allow}
          </button>
          <button type="button" class="btn" onClick={props.onNotNow}>
            {t.common.notNow}
          </button>
        </div>
      </>
    );
  return (
    <>
      <p>{r[problem.kind]}</p>
      <div class="actions">
        <button type="button" class="btn" disabled={left > 0} onClick={retry}>
          {left > 0 ? t.scan.wait(left) : t.common.tryAgain}
        </button>
      </div>
    </>
  );
}

/** Local brand search alongside the basic food table; never sends keystrokes to a provider. */
export function CatalogGroup(props: { query: string; onFood: (f: Food) => void }) {
  const lang = useLanguage();
  const query = props.query.trim();
  const hits = useQuery(query.length >= 2 ? `catalog:${lang}:${query}` : null, () => api.searchCatalog(query)).data;
  if (!hits?.length) return null;
  return (
    <section class="group">
      <h3 class="group-head">{t.add.catalog}</h3>
      <ul class="food-list">
        {hits.map(({ draft, share, source }) => (
          <Row key={draft.code} share={share} kcal={draft.nutrients.kcal ?? 0}
            name={draft.name} aside={draft.brand}
            second={t.add.tableLine(null, '100 g', energyFig(draft.nutrients.kcal ?? null))}
            onOpen={() => foodForm.set({ draft, note: t.add.catalogCheck, labelSource: source, onSaved: props.onFood })}
          />
        ))}
      </ul>
    </section>
  );
}

/** A button that becomes a group of results. */
export function OnlineGroup(props: { query: string; onFood: (f: Food) => void }) {
  const query = props.query.trim();
  const [asked, setAsked] = useState<string | null>(null);
  const [answer, setAnswer] = useState<OnlineSearch | null>(null);
  const revision = useRef(0);
  useEffect(() => {
    setAsked(null);
    setAnswer(null);
    return () => { revision.current++; };
  }, [query]);
  const run = async () => {
    const current = ++revision.current;
    setAsked(query);
    setAnswer(null);
    try {
      const result = await api.searchOnline(query);
      if (current === revision.current) setAnswer(result);
    } catch (e) {
      if (current !== revision.current) return;
      fail(e);
      setAsked(null);
    }
  };
  const pick = async (item: Extract<OnlineSearch, { kind: 'results' }>['items'][number]) => {
    if (item.own_food_id !== null) {
      try {
        props.onFood(await api.food(item.own_food_id));
      } catch (e) {
        fail(e);
      }
    } else foodForm.set({ draft: item.draft, note: t.scan.result.found, onSaved: props.onFood });
  };
  if (!query) return null;
  if (asked !== query)
    return (
      <li>
        <button type="button" class="action-row" onClick={() => void run()}>
          <Icon name="magnifyingglass" size={16} />
          {t.add.online(query)}
        </button>
      </li>
    );
  return (
    <li class="group online">
      <h3 class="group-head">{t.add.onlineTitle}</h3>
      <div role="status">
        {!answer && <p class="group-note ink-3">{t.common.loading}</p>}
        {answer?.kind === 'results' && !answer.items.length && <p class="group-note">{t.add.onlineNone(query)}</p>}
      </div>
      {answer?.kind === 'results' && answer.items.length > 0 && (
        <ul class="food-list">
          {answer.items.map((i, n) => (
            <Row
              key={n}
              share={i.share}
              kcal={i.draft.nutrients.kcal ?? 1}
              name={i.draft.name}
              aside={i.draft.brand}
              second={
                i.own_food_id !== null
                  ? t.add.onlineOwn
                  : i.draft.nutrients.kcal != null && t.add.tableLine(null, i.draft.basis === 'per100' ? `100\u00a0${i.draft.measure}` : t.foods.serving, energyFig(i.draft.nutrients.kcal))
              }
              onOpen={() => void pick(i)}
            />
          ))}
        </ul>
      )}
      {answer && answer.kind !== 'results' && (
        <div class="group-note stack-s">
          <Problem problem={answer} what="search" retry={() => void run()} onNotNow={() => setAsked(null)} />
        </div>
      )}
    </li>
  );
}

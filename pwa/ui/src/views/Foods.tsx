// Your foods, recipes and saved meals. On wide windows the list stays beside what is open.
import { useEffect, useState } from 'preact/hooks';
import { act, done, logSavedMeal } from '../actions';
import { api, type Food, type FoodFilter, type NutrientKey, type Nutrients, type SavedMeal } from '../api';
import { Select, TextField } from '../components/Fields';
import { Row, TableGroup, arrowThrough, asideOf, basisText, prepText, useOwnFoods } from '../components/FoodList';
import { Unknown, energyFig, nutrientHidden, nutrientText, useHidden } from '../components/figures';
import { Icon } from '../components/Icon';
import { Menu } from '../components/Menu';
import { Sheet, SheetHead, useMedia } from '../components/Sheet';
import { ErrorState, Loading } from '../components/States';
import { Tabs } from '../components/Tabs';
import { toast } from '../components/Toast';
import { useDebounced, useQuery, useSettings, useToday } from '../data';
import { amountText, num, percent } from '../format';
import { nativeMobile } from '../native-mobile';
import { navigate } from '../router';
import { mealName, t } from '../strings';
import { adding, draftOf, emptyDraft, foodForm, mealForm, printedCode, recipeForm, scanning } from '../ui';
import { CatalogGroup, OnlineGroup } from './Online';
import { ScanFlow } from './Scan';

type Tab = FoodFilter | 'meals';
let lastTab: Tab = 'all';
let lastText = '';

export function Foods(props: { route: string }) {
  const [, first, id] = props.route.split('/');
  const open = id ? { kind: first === 'meals' ? ('meal' as const) : ('food' as const), id: Number(id) } : null;
  const wide = useMedia('(min-width: 1100px)');
  const [tab, setTabState] = useState<Tab>(open?.kind === 'meal' ? 'meals' : lastTab);
  const [text, setTextState] = useState(lastText);
  const setTab = (v: Tab) => setTabState((lastTab = v));
  const setText = (v: string) => setTextState((lastText = v));
  const detail = open && (open.kind === 'meal' ? <MealDetail key={open.id} id={open.id} /> : <FoodDetail key={open.id} id={open.id} />);

  if (open && !wide)
    return (
      <div class="page">
        <header class="page-head back-head">
          <a class="btn quiet" href="#/foods">
            <Icon name="chevron.left" size={15} />
            {t.foods.title}
          </a>
        </header>
        {detail}
      </div>
    );
  return (
    <div class="page foods">
      <header class="page-head">
        <h1 class="t-title">{t.foods.title}</h1>
        <div class="actions">
          <button type="button" class="btn scan" aria-label={t.foods.scan} onClick={() => scanning.set(true)}>
            <Icon name="barcode.viewfinder" size={18} />
            <span>{t.foods.scan}</span>
          </button>
          <NewButton tab={tab} />
        </div>
      </header>
      <div class="split">
        <section onKeyDown={arrowThrough}>
          <Tabs
            label={t.foods.tabsLabel}
            value={tab}
            onChange={setTab}
            items={(['all', 'favourites', 'recipes', 'meals'] as const).map((v) => ({ value: v, label: t.foods.tabs[v] }))}
          />
          {tab === 'meals' ? (
            <MealList current={open?.kind === 'meal' ? open.id : null} />
          ) : (
            <FoodSearch tab={tab} text={text} setText={setText} current={open?.kind === 'food' ? open.id : null} />
          )}
        </section>
        {wide && <section class="detail">{detail ?? <p class="quiet-state pick">{t.foods.pick}</p>}</section>}
      </div>
      <ScanSheet />
    </div>
  );
}

const openFood = (f: Food) => navigate(`/foods/${f.id}`);

function NewButton(props: { tab: Tab }) {
  const f = t.foods;
  const [label, run] =
    props.tab === 'recipes' ? [f.newRecipe, () => recipeForm.set({ food_id: null, onSaved: openFood })]
    : props.tab === 'meals' ? [f.newMeal, () => mealForm.set({ id: null })]
    : [f.new, () => foodForm.set({ draft: emptyDraft(), onSaved: openFood })];
  return (
    <button type="button" class="btn" onClick={run}>
      <Icon name="plus" size={15} />
      {label}
    </button>
  );
}

function ScanSheet() {
  const open = scanning.use();
  const close = () => scanning.set(false);
  return (
    <Sheet open={open} onClose={close} label={t.scan.title}>
      <SheetHead title={t.scan.title} onClose={close} />
      <div class="sheet-body">
        <ScanFlow
          source="foods"
          onFood={(f) => {
            close();
            openFood(f);
          }}
          onSearch={() => {
            close();
            if (!nativeMobile) requestAnimationFrame(() => document.querySelector<HTMLElement>('.foods [data-search]')?.focus());
          }}
        />
      </div>
    </Sheet>
  );
}

function FoodSearch(props: { tab: FoodFilter; text: string; setText: (s: string) => void; current: number | null }) {
  const { tab, text } = props;
  const query = useDebounced(text.trim(), 60);
  const own = useOwnFoods(query, tab);
  const items = own.data?.items ?? [];
  const row = (f: Food, matched: string | null = null) => (
    <Row
      key={f.id}
      share={f.share}
      kcal={f.nutrients.kcal}
      name={f.name}
      lang={f.name_lang}
      aside={asideOf(f)}
      second={f.saved ? t.foods.per(energyFig(f.nutrients.kcal), basisText(f)) : t.add.tableLine(matched, basisText(f), energyFig(f.nutrients.kcal))}
      href={`#/foods/${f.id}`}
      current={props.current === f.id}
    />
  );
  const none = own.data && !items.length;
  return (
    <>
      <TextField label={t.foods.search} quietLabel class="add-search on-page" value={text} onChange={props.setText} placeholder={t.foods.search} search />
      {own.error && <ErrorState error={own.error} retry={own.retry} />}
      {!own.data && !own.error && <Loading slow={own.slow} />}
      {items.length > 0 && (
        <section class="group">
          {query && <h2 class="group-head">{t.add.yours}</h2>}
          <ul class="food-list">{items.map((f) => row(f))}</ul>
          {own.more && (
            <button type="button" class="more-btn text-btn" onClick={own.more}>
              {t.foods.more}
            </button>
          )}
        </section>
      )}
      {query && tab === 'all' && <CatalogGroup query={query} onFood={openFood} />}
      {query && tab === 'all' && <TableGroup query={query} render={(h) => row(h.food, h.matched)} />}
      {none && !query && <Empty tab={tab} />}
      {query && own.data && tab === 'all' && (
        <ul class="action-list">
          {none && (
            <li>
              <button type="button" class="action-row" onClick={() => foodForm.set({ draft: emptyDraft({ name: query }), onSaved: openFood })}>
                <Icon name="plus" size={14} />
                {t.foods.newNamed(query)}
              </button>
            </li>
          )}
          <OnlineGroup query={query} onFood={openFood} />
        </ul>
      )}
      {query && none && tab !== 'all' && <p class="group-note ink-2">{t.foods.noMatch(query)}</p>}
    </>
  );
}

function Empty(props: { tab: FoodFilter }) {
  const sources = useQuery(props.tab === 'all' ? 'sources' : null, api.dataSources).data;
  if (props.tab === 'favourites') return <p class="quiet-state">{t.foods.emptyFavourites}</p>;
  if (props.tab === 'recipes') return <p class="quiet-state">{t.foods.emptyRecipes}</p>;
  const n = sources?.reduce((s, x) => s + (x.foods ?? 0), 0);
  return (
    <div class="quiet-state">
      <h2 class="t-head">{t.foods.emptyTitle}</h2>
      <p>{t.foods.empty(n ? num(Math.floor(n / 100) * 100) : null)}</p>
      <div class="actions">
        <button type="button" class="btn" onClick={() => foodForm.set({ draft: emptyDraft(), onSaved: openFood })}>
          {t.foods.new}
        </button>
        <button type="button" class="btn" onClick={() => scanning.set(true)}>
          {t.foods.scan}
        </button>
      </div>
    </div>
  );
}

// ---- one food ----

const EU: NutrientKey[] = ['kcal', 'kj', 'fat_g', 'saturated_g', 'carbs_g', 'sugars_g', 'fibre_g', 'protein_g', 'salt_g'];
const US: NutrientKey[] = ['kcal', 'fat_g', 'saturated_g', 'sodium_mg', 'carbs_g', 'fibre_g', 'sugars_g', 'added_sugars_g', 'protein_g'];
/** Shown only when a food has them. */
const EXTRA: NutrientKey[] = ['polyols_g', 'erythritol_g', 'alcohol_g', 'organic_acids_g'];
export const MICRO: NutrientKey[] = [
  'vitamin_a_ug_rae', 'vitamin_c_mg', 'vitamin_d_ug', 'vitamin_e_mg', 'vitamin_b12_ug', 'niacin_mg_ne', 'folate_ug_dfe',
  'calcium_mg', 'iron_mg', 'magnesium_mg', 'potassium_mg', 'zinc_mg', 'iodine_ug',
];
export const PART_OF = new Set<NutrientKey>(['saturated_g', 'sugars_g', 'added_sugars_g', 'erythritol_g']);

function FoodDetail(props: { id: number }) {
  const q = useQuery(`food:${props.id}`, () => api.food(props.id));
  const f = q.data;
  if (q.error) return <ErrorState error={q.error} retry={q.retry} />;
  if (!f) return <Loading slow={q.slow} />;
  return <FoodView food={f} />;
}

function FoodView(props: { food: Food }) {
  const f = props.food;
  const isRecipe = f.kind === 'recipe';
  const edit = () => (isRecipe ? recipeForm.set({ food_id: f.id }) : foodForm.set({ draft: draftOf(f), onSaved: openFood }));
  const remove = async () => {
    if (!(await done(() => api.archiveFood(f.id)))) return;
    navigate('/foods');
    toast(t.foods.deleted(f.name), () => act(() => api.restoreFood(f.id)));
  };
  const sub = [prepText(f), isRecipe ? t.foods.recipe : f.brand].filter(Boolean).join(', ');
  return (
    <article class="food">
      <header class="food-head">

        <div class="names">
          <h2 class="t-large" lang={f.name_lang ?? undefined}>
            {f.name}
          </h2>
          {(sub || f.alt_name) && <p class="ink-3">{sub || f.alt_name}</p>}
          {sub && f.alt_name && <p class="ink-3">{f.alt_name}</p>}
        </div>
        <button
          type="button"
          class="ib"
          aria-pressed={f.favourite}
          aria-label={f.favourite ? t.foods.unstar : t.foods.star}
          title={f.favourite ? t.foods.unstar : t.foods.star}
          onClick={() => void act(() => api.setFavourite(f.id, !f.favourite))}
        >
          <Icon name={f.favourite ? 'star.fill' : 'star'} size={18} />
        </button>
        {f.saved && !f.archived && (
          <Menu
            label={t.common.moreFor(f.name)}
            items={[
              ...(isRecipe
                ? []
                : [
                    {
                      label: t.foods.duplicate,
                      icon: 'doc.on.doc' as const,
                      onSelect: () => foodForm.set({ draft: { ...draftOf(f), id: null, code: null, name: t.foods.copyName(f.name) }, onSaved: openFood }),
                    },
                    'rule' as const,
                  ]),
              { label: t.common.delete, icon: 'trash', danger: true, onSelect: () => void remove() },
            ]}
          />
        )}
      </header>
      {f.archived ? (
        <div class="note stack-s">
          <p>{t.foods.archived}</p>
          <p>
            <button type="button" class="text-btn" onClick={() => void act(() => api.restoreFood(f.id))}>
              {t.foods.restore}
            </button>
          </p>
        </div>
      ) : (
        <div class="actions food-actions">
          <button type="button" class="btn primary" onClick={() => adding.set({ food: f })}>
            {t.foods.log}
          </button>
          <button type="button" class="btn" onClick={edit}>
            {t.common.edit}
          </button>
          {!f.saved && <span class="hint">{t.foods.editCopy}</span>}
        </div>
      )}
      <ShareStrip food={f} />
      <LabelTable food={f} />
      {isRecipe && <RecipePart food={f} />}
      <dl class="facts">
        {f.portions.length > 0 && (
          <div>
            <dt>{t.foods.portions}</dt>
            <dd>{f.portions.map((p) => `${p.label}, ${amountText({ quantity: p.size, unit: f.measure, portion_id: null }, null)}`).join('; ')}</dd>
          </div>
        )}
        {f.density_g_per_ml !== null && (
          <div>
            <dt>{t.foods.density}</dt>
            <dd>{num(f.density_g_per_ml, 2)} g/ml</dd>
          </div>
        )}
        {f.code && (
          <div>
            <dt>{t.foods.code}</dt>
            <dd class="code">{printedCode(f.code)}</dd>
          </div>
        )}
        {!f.ref && !isRecipe && (
          <div>
            <dt>{t.foods.checked}</dt>
            <dd>{f.verified ? t.foods.yes : t.foods.no}</dd>
          </div>
        )}
      </dl>
      <p class="t-small ink-3 source">
        <Source food={f} />
      </p>
    </article>
  );
}

function ShareStrip(props: { food: Food }) {
  const hidden = useHidden();
  const s = props.food.share;
  const parts = (['protein', 'carbs', 'fat', 'other', 'unknown'] as const).filter((k) => s[k] >= 0.005);
  if (hidden.macros || !parts.length) return null;
  return (
    <div class="share">
      <ul class="legend-row">
        {parts.map((k) => (
          <li key={k}>
            {t.macro[k]}
            {' '}{percent(s[k] * 100)}
          </li>
        ))}
      </ul>
    </div>
  );
}

function LabelTable(props: { food: Food }) {
  const f = props.food;
  const region = useSettings().region;
  const hidden = useHidden();
  const us = f.carb_basis === 'us';
  const order = region === 'US' ? US : EU;
  const n = f.nutrients;
  const keys = [...order.filter((k) => k !== 'kj' || n.kj !== null), ...EXTRA.filter((k) => n[k] !== null)].filter((k) => !nutrientHidden(k, hidden));
  const micro = MICRO.filter((k) => n[k] !== null);

  // The second column: a serving or portion of a per-100 food, or 100 g of a per-serving one.
  const plain = { quantity: 100, unit: f.measure, portion_id: null } as const;
  const other =
    f.basis === 'serving' ? (f.serving_size ? { label: `100\u00a0${f.measure}`, amount: plain } : null)
    : f.serving_size ? { label: amountText({ quantity: f.serving_size, unit: f.measure, portion_id: null }, null), amount: { quantity: 1, unit: 'serving', portion_id: null } as const }
    : f.portions[0] ? { label: amountText({ quantity: f.portions[0].size, unit: f.measure, portion_id: null }, null), amount: { quantity: 1, unit: 'portion', portion_id: f.portions[0].id } as const }
    : null;
  const second = useQuery(other ? `preview:col:${f.id}:${f.version}` : null, () => api.previewEntry({ food_id: f.id, amount: other!.amount })).data;
  const net = useQuery(us ? `net:${f.id}:${f.version}` : null, () => api.checkFood(draftOf(f))).data;
  const cell = (key: NutrientKey, of: Nutrients | undefined) => {
    const v = of?.[key] ?? null;
    return v === null ? <Unknown /> : nutrientText(key, v);
  };
  const line = (k: NutrientKey) => (
    <tr key={k} class={PART_OF.has(k) ? 'sub' : undefined}>
      <th scope="row">{(us && t.nutrientUS[k]) || t.nutrient[k]}</th>
      <td class="num">{cell(k, n)}</td>
      {/* Entries count carbohydrate without fibre, so a US total has no figure per serving. */}
      {other && <td class="num">{us && k === 'carbs_g' ? '' : second && cell(k, second.nutrients)}</td>}
    </tr>
  );
  return (
    <div class="scroll-x">
      <table class="ruled label-table">
        <caption class="sr">{t.foods.label}</caption>
        <thead>
          <tr>
            <th scope="col">
              <span class="sr">{t.foods.nutrient}</span>
            </th>
            <th scope="col" class="num">
              {basisText(f)}
            </th>
            {other && (
              <th scope="col" class="num">
                {other.label}
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {keys.map((k) =>
            us && k === 'carbs_g' ? (
              <>
                {line(k)}
                <tr key="net" class="sub">
                  <th scope="row">{t.foods.withoutFibre}</th>
                  <td class="num">{net && nutrientText('carbs_g', net.net_carbs_g)}</td>
                  {other && <td class="num">{second && cell('carbs_g', second.nutrients)}</td>}
                </tr>
              </>
            ) : (
              line(k)
            ),
          )}
        </tbody>
        {micro.length > 0 && (
          <tbody class="micro">
            <tr>
              <th scope="rowgroup" colSpan={other ? 3 : 2}>
                {t.nutrients.vitamins}
              </th>
            </tr>
            {micro.map(line)}
          </tbody>
        )}
      </table>
    </div>
  );
}

/** Where the values come from, with the credit its licence asks for. */
export function Source(props: { food: Food }) {
  const f = props.food;
  const s = t.foods;
  const licence = (href: string, text: string) => (
    <a href={href} target="_blank" rel="noreferrer license">
      {text}
    </a>
  );
  const bls = (
    <>
      <a href="https://blsdb.de" target="_blank" rel="noreferrer">
        {s.bls}
      </a>
      , {licence('https://creativecommons.org/licenses/by/4.0/', s.blsLicence)}
    </>
  );
  const usda = (
    <a href="https://fdc.nal.usda.gov" target="_blank" rel="noreferrer">
      {s.usda}
    </a>
  );
  const table = f.ref?.startsWith('usda:') ? (
    <>
      {usda}, {licence('https://creativecommons.org/publicdomain/zero/1.0/', s.usdaLicence)}. {s.usdaName}
    </>
  ) : (
    <>
      {bls}
      {f.portions_source === 'usda' && (
        <>
          . {s.usdaPortions} {usda}
        </>
      )}
    </>
  );
  if (f.ref)
    return f.source === 'bls' || f.source === 'usda' ? (
      table
    ) : (
      <>
        {s.startedFrom} {table}
      </>
    );
  return (
    <>
      {s.sources[f.source]}
      {f.source === 'openfoodfacts' && f.code && (
        <>
          .{' '}
          <a href={`https://world.openfoodfacts.org/product/${printedCode(f.code)}`} target="_blank" rel="noreferrer">
            {s.openOff}
          </a>
        </>
      )}
    </>
  );
}

function RecipePart(props: { food: Food }) {
  const hidden = useHidden();
  const r = useQuery(`recipe:${props.food.id}`, () => api.recipe(props.food.id)).data;
  if (!r) return null;
  const g = (v: number) => amountText({ quantity: Math.round(v), unit: 'g', portion_id: null }, null);
  const refresh = async () => {
    const saved = await act(() =>
      api.saveRecipe({
        food_id: r.food.id,
        name: r.food.name,
        ingredients: r.ingredients.map((i) => ({ food_id: i.food_id, amount: i.amount })),
        cooked_weight_g: r.cooked_weight_g,
        servings: r.servings,
      }),
    );
    if (saved) toast(t.foods.updated);
  };
  return (
    <section class="recipe-part">
      {r.stale && (
        <div class="note line">
          <span>{t.foods.stale}</span>
          <button type="button" class="text-btn" onClick={() => void refresh()}>
            {t.foods.updateRecipe}
          </button>
        </div>
      )}
      <h3 class="t-head">{t.foods.ingredients}</h3>
      <ul class="plain-rows">
        {r.ingredients.map((i, n) => (
          <li key={n}>

            <span class="name">
              {i.archived ? i.name : <a href={`#/foods/${i.food_id}`}>{i.name}</a>}
              {i.archived && <span class="ink-3"> {t.recipeForm.deletedIngredient}</span>}
            </span>
            <span class="ink-2 num">{amountText(i.amount, i.amount_label)}</span>
            {!hidden.calories && <span class="num kcal">{energyFig(i.nutrients.kcal)}</span>}
          </li>
        ))}
      </ul>
      <p class="t-small ink-3">
        {t.foods.makes(num(r.servings, 1), r.servings === 1)}
        {r.raw_weight_g !== null && r.cooked_weight_g !== null && r.yield_factor !== null && (
          <>. {t.foods.yieldLine(g(r.raw_weight_g), g(r.cooked_weight_g), num(r.yield_factor, 2))}</>
        )}
      </p>
    </section>
  );
}

// ---- saved meals ----

function MealList(props: { current: number | null }) {
  const q = useQuery('meals', api.savedMeals);
  if (q.error) return <ErrorState error={q.error} retry={q.retry} />;
  if (!q.data) return <Loading slow={q.slow} />;
  if (!q.data.length) return <p class="quiet-state">{t.foods.emptyMeals}</p>;
  return (
    <ul class="food-list meals-list">
      {q.data.map((m) => (
        <Row
          key={m.id}
          share={m.share}
          kcal={m.kcal}
          name={m.name}
          second={[energyFig(m.kcal), t.mealForm.count(m.items.length)].filter(Boolean).join(', ')}
          href={`#/meals/${m.id}`}
          current={props.current === m.id}
        />
      ))}
    </ul>
  );
}

function MealDetail(props: { id: number }) {
  const q = useQuery('meals', api.savedMeals);
  const today = useToday();
  const hidden = useHidden();
  const day = useQuery(`day:${today}`, () => api.day(today)).data;
  const [slot, setSlot] = useState<number | null>(null);
  const m = q.data?.find((x) => x.id === props.id);
  useEffect(() => setSlot(null), [props.id]);
  if (q.error) return <ErrorState error={q.error} retry={q.retry} />;
  if (!m || !day) return q.data && !m ? <p class="quiet-state">{t.error.code.not_found}</p> : <Loading slow={q.slow} />;
  const at = slot ?? day.suggested_meal_id;
  const remove = async (meal: SavedMeal) => {
    if (!(await done(() => api.deleteMeal(meal.id)))) return;
    navigate('/foods');
    toast(t.mealForm.deleted(meal.name), () =>
      act(() => api.saveMeal({ id: null, name: meal.name, items: meal.items.map((i) => ({ food_id: i.food_id, amount: i.amount })) })),
    );
  };
  return (
    <article class="food meal">
      <header class="food-head">
        <div class="names">
          <h2 class="t-large">{m.name}</h2>
          <p class="ink-3">{[energyFig(m.kcal), t.mealForm.count(m.items.length)].filter(Boolean).join(', ')}</p>
        </div>
        <Menu label={t.common.moreFor(m.name)} items={[{ label: t.common.delete, icon: 'trash', danger: true, onSelect: () => void remove(m) }]} />
      </header>
      <div class="actions food-actions">
        <Select label={t.mealForm.logAs} quietLabel value={at} options={day.meals.map((x) => ({ value: x.slot.id, label: mealName(x.slot) }))} onChange={setSlot} />
        <button type="button" class="btn primary" onClick={() => void logSavedMeal(m, today, at)}>
          {t.mealForm.log}
        </button>
        <button type="button" class="btn" onClick={() => mealForm.set({ id: m.id })}>
          {t.common.edit}
        </button>
      </div>
      <div class="meal-body">
        <ul class="plain-rows">
          {m.items.map((i, n) => (
            <li key={n}>

              <span class="name">
                <a href={`#/foods/${i.food_id}`}>{i.name}</a>
              </span>
              <span class="ink-2 num">{amountText(i.amount, i.amount_label)}</span>
              {!hidden.calories && <span class="num kcal">{energyFig(i.nutrients.kcal)}</span>}
            </li>
          ))}
        </ul>
      </div>
    </article>
  );
}

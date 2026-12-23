// Adding food. On wide windows a panel beside the diary, so the cloth weaves while you add;
// on a phone a sheet.
import type { ComponentChildren, RefObject } from 'preact';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { copyEntries, fail, log, logSavedMeal } from '../actions';
import { aiPreferences } from '../ai/preferences';
import { api, type Day, type DiaryDate, type Entry, type Food, type LogItem, type ParsedItem, type SavedMeal, type Suggestions } from '../api';
import { AmountChips, AmountFields, Worth, asAmount, startAmount, usePreview, type AmountDraft } from '../components/AmountEditor';
import { EnergyField, NumberField, Segments, Select, TextField } from '../components/Fields';
import { FoodRow, Row, TableGroup, arrowThrough, useOwnFoods } from '../components/FoodList';
import { Kcal, energyFig, useHidden } from '../components/figures';
import { Icon } from '../components/Icon';
import { Sheet, SheetHead, useMedia } from '../components/Sheet';
import { Tabs } from '../components/Tabs';
import { Loading } from '../components/States';
import { useDebounced, useQuery, useToday } from '../data';
import { dateText, dayRef, weekday } from '../dates';
import { num } from '../format';
import { inMobileUI } from '../pwa';
import { useOverlay } from '../router';
import { mealName, t } from '../strings';
import { adding, emptyDraft, foodForm, recipeForm, viewedDay } from '../ui';
import { CatalogGroup, OnlineGroup } from './Online';
import { AiRecipeAction } from './AiRecipe';
import { ScanFlow } from './Scan';
import { figureWords } from './Today';

type Step = { kind: 'search' } | { kind: 'amount'; food: Food } | { kind: 'quick'; name: string } | { kind: 'scan' };
const SEARCH: Step = { kind: 'search' };

export function AddPanel() {
  const request = adding.use();
  const close = () => adding.set(null);
  return (
    <Sheet open={request !== null} onClose={close} kind="dock" foodPanel label={t.nav.add}>
      <Panel onClose={close} />
    </Sheet>
  );
}

function Panel(props: { onClose: () => void }) {
  const request = adding.use();
  const today = useToday();
  const date = viewedDay.use() ?? today;
  const day = useQuery(`day:${date}`, () => api.day(date)).data;
  const beside = useMedia('(min-width: 1100px)');
  const [step, setStep] = useState<Step>(() => (request?.food ? { kind: 'amount', food: request.food } : request?.scan ? { kind: 'scan' } : SEARCH));
  const [meal, setMeal] = useState<number | null>(request?.meal_id ?? null);
  const [text, setText] = useState('');
  const [added, setAdded] = useState(0);
  const [shelf, setShelf] = useState<'foods' | 'recipes'>('foods');
  const field = useRef<HTMLInputElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const meal_id = meal ?? day?.suggested_meal_id ?? 0;

  const toSearch = useCallback((select = true) => {
    setStep(SEARCH);
    if (inMobileUI()) return;
    requestAnimationFrame(() => {
      field.current?.focus({ preventScroll: true });
      if (select) field.current?.select();
    });
  }, []);
  useOverlay(step.kind !== 'search', () => toSearch(false));

  // The panel stays open while other buttons ask for it again.
  const first = useRef(true);
  useEffect(() => {
    if (!request) return;
    if (request.meal_id !== undefined) setMeal(request.meal_id);
    if (request.food) setStep({ kind: 'amount', food: request.food });
    else if (request.scan) setStep((current) => current.kind === 'scan' ? current : { kind: 'scan' });
    else if (!first.current) toSearch();
    first.current = false;
  }, [request]);
  useLayoutEffect(() => {
    if (body.current) body.current.scrollTop = 0;
  }, [step, text]);

  const count = (entries: Entry[] | undefined) => {
    if (entries) setAdded((n) => n + entries.length);
    return !!entries;
  };
  const add = async (items: LogItem[]) => {
    try {
      return count(await log({ date, meal_id, items }));
    } catch (e) {
      fail(e);
      return false;
    }
  };
  const open = (food: Food) => setStep({ kind: 'amount', food });

  const titles = { amount: null, quick: t.quick.title, scan: t.scan.title, search: null };
  const meals = (day?.meals ?? []).map((m) => ({ value: m.slot.id, label: mealName(m.slot) }));
  return (
    <>
      <SheetHead onClose={props.onClose} onBack={step.kind === 'search' ? undefined : () => toSearch(false)}>
        {titles[step.kind] ? (
          <h2 class="t-head">{titles[step.kind]}</h2>
        ) : (
          <h2 class="t-head add-to">
            <span>{t.add.title}</span>
            <span class="meal-pick">
              <span aria-hidden="true">{meals.find((m) => m.value === meal_id)?.label}</span>
              <select aria-label={t.add.meal} value={String(meal_id)} onChange={(e) => setMeal(Number(e.currentTarget.value))}>
                {meals.map((m) => (
                  <option key={m.value} value={String(m.value)} selected={m.value === meal_id}>
                    {m.label}
                  </option>
                ))}
              </select>
              <Icon name="chevron.down" size={13} />
            </span>
            {date !== today && (
              <span class="t-small ink-3">
                {weekday(date)} {dateText(date, today)}
              </span>
            )}
          </h2>
        )}
      </SheetHead>
      <div class={`sheet-body add step-${step.kind}`} ref={body} onKeyDown={arrowThrough}>
        {step.kind === 'search' && (
          <>
          <Segments class="entry-shelves" quietLabel label={t.add.shelfLabel} value={shelf}
            options={[{ value: 'foods', label: t.add.foodShelf }, { value: 'recipes', label: t.add.recipeShelf }]}
            onChange={(v: 'foods' | 'recipes') => { setShelf(v); setText(''); if (body.current) body.current.scrollTop = 0; }} />
          {shelf === 'recipes' ? <RecipeShelf onOpen={open} onLog={add} /> : <SearchStep
            text={text}
            setText={setText}
            field={field}
            date={date}
            meal_id={meal_id}
            onOpen={open}
            onAdd={add}
            onStep={setStep}
            onMeal={async (m) => count(await logSavedMeal(m, date, meal_id))}
            onCopy={async (ids) => count(await copyEntries(ids, date, meal_id))}
            onFocus={toSearch}
          />}
          </>
        )}
        {step.kind === 'amount' && (
          <AmountStep
            key={step.food.id}
            food={step.food}
            onAdd={async (item) => {
              if (await add([item])) toSearch();
            }}
          />
        )}
        {step.kind === 'quick' && (
          <QuickStep
            name={step.name}
            onAdd={async (item) => {
              if (await add([item])) toSearch();
            }}
          />
        )}
        {step.kind === 'scan' && <ScanFlow source="add" onFood={open} onSearch={() => toSearch()} />}
      </div>
      {!beside && step.kind === 'search' && day && (
        <footer class="sheet-foot add-foot">
          <span class="ink-2">{t.add.footer(added, footWords(day))}</span>
          <button type="button" class="btn primary" onClick={props.onClose}>
            {t.common.done}
          </button>
        </footer>
      )}
    </>
  );
}
const footWords = (day: Day) => (day.target ? figureWords(day) : null);

// ---- searching ----

function RecipeShelf(props: { onOpen: (food: Food) => void; onLog: (items: LogItem[]) => Promise<boolean> }) {
  const [text, setText] = useState('');
  const query = useDebounced(text.trim(), 60);
  const own = useOwnFoods(query, 'recipes');
  const aiEnabled = aiPreferences.use().enabled;
  return (
    <section class="recipe-shelf">
      <TextField search quietLabel class="add-search" label={t.add.recipeSearch} placeholder={t.add.recipeSearch}
        value={text} onChange={setText} />
      <button class="btn primary wide recipe-create" type="button" onClick={() => recipeForm.set({ food_id: null, diary: true, name: text.trim(), onSaved: props.onOpen })}>
        <Icon name="plus" size={20} />{t.add.createRecipe}
      </button>
      {aiEnabled && <ul class="action-list ai-entry"><AiRecipeAction text={text} onSaved={props.onOpen} onLog={props.onLog} /></ul>}
      <h3 class="group-head">{t.add.savedRecipes}</h3>
      {own.error ? <p role="status">{t.add.recipeError}</p> : own.data ? (
        own.data.items.length ? <>
          <ul class="food-list">{own.data.items.map((f) => <FoodRow key={f.id} food={f} onOpen={() => props.onOpen(f)} />)}</ul>
          {own.more && <button class="more-btn text-btn" type="button" onClick={own.more}>{t.add.more}</button>}
        </> : <p class="group-note">{query ? t.add.noMatch(query) : t.add.recipeEmpty}</p>
      ) : <Loading slow={own.slow} />}
    </section>
  );
}

function SearchStep(props: {
  text: string;
  setText: (s: string) => void;
  field: RefObject<HTMLInputElement | null>;
  date: DiaryDate;
  meal_id: number;
  onOpen: (f: Food) => void;
  onAdd: (items: LogItem[]) => Promise<boolean>;
  onStep: (s: Step) => void;
  onMeal: (m: SavedMeal) => Promise<unknown>;
  onCopy: (ids: number[]) => Promise<unknown>;
  onFocus: (select?: boolean) => void;
}) {
  const { text, setText, onOpen, onAdd } = props;
  const aiEnabled = aiPreferences.use().enabled;
  const query = useDebounced(text.trim(), 60);
  const own = useOwnFoods(query);
  const suggestKey = `suggest:${props.date}:${props.meal_id}`;
  const suggestions = useQuery(query ? null : suggestKey,
    () => api.suggestions({ date: props.date, meal_id: props.meal_id }));
  const currentSuggestions = suggestions.key === suggestKey ? suggestions.data : undefined;
  const waitingSuggestions = inMobileUI() && !query && !currentSuggestions && !suggestions.error;
  const parsed = useQuery(query ? `parse:${query}` : null, () => api.parseText(query));
  // "200 g skyr, 2 eggs" is a list to confirm; a name that is found as it stands is a search.
  const list = parsed.key === `parse:${query}` ? parsed.data : undefined;
  const ownHits = query ? (own.data?.items ?? []) : [];
  const says = !!list && (list.length > 1 || list.some((i) => i.amount || i.count !== null || i.quick_kcal !== null));
  const confirm = !!query && says && !ownHits.length;
  const name = confirm ? '' : query;
  const render = (f: Food, matched: string | null = null) => (
    <FoodRow
      key={f.id}
      food={f}
      matched={matched}
      onOpen={() => onOpen(f)}
      onAdd={() => void onAdd([{ food_id: f.id, amount: f.suggested.amount }])}
    />
  );
  return (
    <>
      <TextField
        label={t.add.search}
        quietLabel
        class="add-search"
        value={text}
        onChange={setText}
        placeholder={t.add.placeholder}
        inputRef={props.field}
        maxLength={500}
        search
        autofocus
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || text.trim() !== query) return;
          const box = (e.currentTarget as HTMLElement).closest('.add')!;
          const go =
            box.querySelector<HTMLElement>('.confirm-add:not(:disabled)') ?? (query && !confirm ? box.querySelector<HTMLElement>('.food-row .open') : null);
          if (!go) return;
          e.preventDefault();
          go.click();
        }}
      />
      <div class="entry-shortcuts">
        <button type="button" onClick={() => props.onStep({ kind: 'scan' })}><Icon name="barcode.viewfinder" size={22} />{t.add.scan}</button>
        <button type="button" onClick={() => props.onStep({ kind: 'quick', name })}><Icon name="pencil" size={21} />{t.add.quickShortcut}</button>
      </div>
      {!query ? (
        currentSuggestions ? <Suggested {...props} suggestions={currentSuggestions} render={render} onExample={setText} />
          : waitingSuggestions ? <div class="food-suggestions-pending"><Loading slow={suggestions.slow} /></div> : null
      ) : confirm ? (
        <ConfirmList
          key={query}
          items={list}
          onAdd={async (items, rest) => {
            if (!(await onAdd(items))) return;
            setText(rest);
            props.onFocus();
          }}
          onSearch={(s) => {
            setText(s);
            props.onFocus(false);
          }}
        />
      ) : (
        <>
          {ownHits.length > 0 && (
            <section class="group">
              <h3 class="group-head">{t.add.yours}</h3>
              <ul class="food-list">{ownHits.map((f) => render(f))}</ul>
              {own.more && (
                <button type="button" class="more-btn text-btn" onClick={own.more}>
                  {t.add.more}
                </button>
              )}
            </section>
          )}
          <CatalogGroup query={query} onFood={onOpen} />
          <TableGroup query={query} render={(h) => render(h.food, h.matched)} />
        </>
      )}
      <ul class="action-list">
        <li>
          <button type="button" class="action-row" onClick={() => foodForm.set({ draft: emptyDraft({ name }), onSaved: onOpen })}>
            <Icon name="plus" size={14} />
            {name ? t.add.newFoodNamed(name) : t.add.newFood}
          </button>
        </li>
        {aiEnabled && <AiRecipeAction text={text} onSaved={onOpen} onLog={onAdd} />}
        {!confirm && <OnlineGroup query={query} onFood={onOpen} />}
      </ul>
    </>
  );
}

type Tab = 'recent' | 'frequent' | 'favourites' | 'meals';
let lastTab: Tab = 'recent';

function Suggested(props: {
  date: DiaryDate;
  suggestions: Suggestions;
  onExample: (q: string) => void;
  render: (f: Food) => ComponentChildren;
  onMeal: (m: SavedMeal) => Promise<unknown>;
  onCopy: (ids: number[]) => Promise<unknown>;
}) {
  const { date, suggestions: s } = props;
  const [tab, setTab] = useState<Tab>(lastTab);
  const last = s.last_time;
  const foods = tab === 'meals' ? [] : s[tab];
  return (
    <>
      {last && (
        <ul class="food-list last-time">
          <li class="food-row">
            <button type="button" class="open" onClick={() => void props.onCopy(last.entry_ids)}>
              <span class="lead-icon">
                <Icon name="doc.on.doc" size={16} />
              </span>
              <span class="text">
                <span class="name">{t.add.lastTime(dayRef(last.date, date))}</span>
                <span class="second">{[energyFig(last.kcal), last.names.join(', ')].filter(Boolean).join(', ')}</span>
              </span>
            </button>
          </li>
        </ul>
      )}
      {!last && !s.recent.length && !s.frequent.length && !s.favourites.length && !s.saved_meals.length ? (
        <section class="entry-starters">
          <h3 class="group-head">{t.add.startTitle}</h3>
          <p>{t.add.startHint}</p>
          <div>{t.add.examples.map((word) => <button type="button" onClick={() => props.onExample(word)} key={word}>{word}</button>)}</div>
        </section>
      ) : <>
      <Tabs
        label={t.add.tabsLabel}
        value={tab}
        onChange={(v) => setTab((lastTab = v))}
        items={(['recent', 'frequent', 'favourites', 'meals'] as const).map((v) => ({ value: v, label: t.add.tabs[v] }))}
      />
      <ul class="food-list">
        {tab === 'meals'
          ? s.saved_meals.map((m) => (
              <Row
                key={m.id}
                share={m.share}
                kcal={m.kcal}
                name={m.name}
                second={[energyFig(m.kcal), m.items.map((i) => i.name).join(', ')].filter(Boolean).join(', ')}
                onOpen={() => void props.onMeal(m)}
                onAdd={() => void props.onMeal(m)}
                addLabel={`${t.common.add}: ${m.name}`}
              />
            ))
          : foods.map((f) => props.render(f))}
      </ul>
      {(tab === 'meals' ? !s.saved_meals.length : !foods.length) && <p class="group-note ink-3">{t.add.empty[tab]}</p>}
      </>}
    </>
  );
}

// ---- "200 g skyr, 2 eggs" ----

interface Line {
  item: ParsedItem;
  food: Food | null;
  draft: AmountDraft;
  gone: boolean;
}
const ask = (f: Food | null): AmountDraft => ({ quantity: null, unit: f?.measure ?? 'g', portion_id: null });
const lineOf = (item: ParsedItem): Line => {
  const food = item.matches[0] ?? null;
  // A bare count of something without portions, or a table food without an amount: ask for it.
  const draft = item.amount ?? (food?.saved && item.count === null ? startAmount(food) : ask(food));
  return { item, food, draft, gone: false };
};

function ConfirmList(props: { items: ParsedItem[]; onAdd: (items: LogItem[], rest: string) => void; onSearch: (text: string) => void }) {
  const [lines, setLines] = useState(() => props.items.map(lineOf));
  const set = (i: number, change: Partial<Line>) => setLines((all) => all.map((l, n) => (n === i ? { ...l, ...change } : l)));
  const shown = lines.filter((l) => !l.gone);
  const usable = shown.filter((l) => l.food || l.item.quick_kcal !== null);
  const ready = usable.length > 0 && usable.every((l) => l.item.quick_kcal !== null || asAmount(l.draft));
  const firstAsked = lines.findIndex((l) => !l.gone && l.food && l.item.quick_kcal === null && !lineOf(l.item).draft.quantity);
  const submit = () => {
    if (!ready) return;
    props.onAdd(
      usable.map((l) =>
        l.food
          ? { food_id: l.food.id, amount: asAmount(l.draft)! }
          : { quick: { name: quickName(l.item.raw), kcal: l.item.quick_kcal!, protein_g: null, carbs_g: null, fat_g: null } },
      ),
      shown
        .filter((l) => !usable.includes(l))
        .map((l) => l.item.raw)
        .join(', '),
    );
  };
  if (!shown.length) return null;
  return (
    <form
      class="confirm"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <h3 class="group-head">{t.add.confirmTitle}</h3>
      <ul>
        {lines.map((l, i) => !l.gone && <ConfirmRow key={i} line={l} first={firstAsked === i} onChange={(c) => set(i, c)} onSearch={props.onSearch} />)}
      </ul>
      <button type="submit" class="btn primary wide confirm-add" disabled={!ready}>
        {t.common.addItems(Math.max(1, usable.length))}
      </button>
    </form>
  );
}
/** "300 kcal Pizza" keeps "Pizza" as its name. */
const quickName = (raw: string) => raw.replace(/[\d.,]+\s*(kcal|kj|cal)\b/i, '').trim() || null;
/** The food in "200 g skyr", for searching again. */
const bare = (raw: string) => raw.replace(/^[\d.,½¼¾\s]+((g|kg|ml|l|el|tl|tbsp|tsp|cups?|oz|lb)\s)?\s*/i, '').trim() || raw;

function ConfirmRow(props: { line: Line; first: boolean; onChange: (c: Partial<Line>) => void; onSearch: (s: string) => void }) {
  const { item, food, draft } = props.line;
  const hidden = useHidden();
  const amount = asAmount(draft);
  const worth = usePreview(food ? { food_id: food.id } : null, amount);
  const bad = worth.error?.code === 'unit_not_convertible';
  const remove = (
    <button type="button" class="ib small" aria-label={t.common.removeNamed(food?.name ?? item.raw)} onClick={() => props.onChange({ gone: true })}>
      <Icon name="xmark" size={13} />
    </button>
  );
  if (item.quick_kcal !== null)
    return (
      <li class="confirm-row">

        <div class="what">
          <span class="name">{quickName(item.raw) ?? t.quickName}</span>
        </div>
        <span class="num">{!hidden.calories && <Kcal v={item.quick_kcal} unit />}</span>
        {remove}
      </li>
    );
  if (!food)
    return (
      <li class="confirm-row">
        <span class="swatch blank" style={{ width: '24px', height: '24px' }} />
        <div class="what">
          <span class="name">{item.raw}</span>
          <span class="second">{t.add.noFood}</span>
          <div class="actions">
            <button type="button" class="text-btn" onClick={() => props.onSearch(bare(item.raw))}>
              {t.add.searchFor}
            </button>
            <button
              type="button"
              class="text-btn"
              onClick={() =>
                foodForm.set({
                  draft: emptyDraft({ name: bare(item.raw) }),
                  onSaved: (f) => props.onChange({ food: f, draft: item.amount && f.units.includes(item.amount.unit) ? item.amount : ask(f) }),
                })
              }
            >
              {t.add.newFood}
            </button>
          </div>
        </div>
        <span />
        {remove}
      </li>
    );
  const choices = item.matches.some((m) => m.id === food.id) ? item.matches : [food, ...item.matches];
  return (
    <li class="confirm-row">

      <div class="what">
        {choices.length > 1 ? (
          <Select
            label={t.add.matchFor(item.raw)}
            quietLabel
            value={food.id}
            options={choices.map((f) => ({ value: f.id, label: f.brand ? `${f.name}, ${f.brand}` : f.name }))}
            onChange={(id) => {
              const f = choices.find((x) => x.id === id)!;
              const fits = f.units.includes(draft.unit) && draft.unit !== 'portion';
              props.onChange({ food: f, draft: fits ? draft : f.saved ? startAmount(f) : ask(f) });
            }}
          />
        ) : (
          <span class="name" lang={food.name_lang ?? undefined}>
            {food.name}
          </span>
        )}
        <AmountFields
          food={food}
          value={draft}
          onChange={(d) => props.onChange({ draft: d })}
          label={item.count !== null ? t.add.weightOf(num(item.count, 2)) : t.today.amount}
          quiet={item.count === null}
          autofocus={props.first}
          error={bad && t.amount.notConvertible}
        />
      </div>
      <span class="num">{!hidden.calories && amount && worth.data && !bad && <Kcal v={worth.data.nutrients.kcal} unit />}</span>
      {remove}
    </li>
  );
}

// ---- one food ----

function AmountStep(props: { food: Food; onAdd: (i: LogItem) => Promise<void> }) {
  const { food } = props;
  const [draft, setDraft] = useState<AmountDraft>(() => startAmount(food));
  const [tried, setTried] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const amount = asAmount(draft);
  const worth = usePreview({ food_id: food.id }, amount);
  const bad = worth.error?.code === 'unit_not_convertible';
  useEffect(() => {
    if (inMobileUI()) return;
    requestAnimationFrame(() => {
      input.current?.focus({ preventScroll: true });
      input.current?.select();
    });
  }, []);
  const submit = () => {
    setTried(true);
    if (amount && !bad) void props.onAdd({ food_id: food.id, amount });
    else input.current?.focus({ preventScroll: true });
  };
  return (
    <form
      class="stack"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <div class="food-title">
        <a class="t-large" href={`#/foods/${food.id}`} lang={food.name_lang ?? undefined}>
          {food.name}
        </a>
        {(food.brand || food.alt_name) && <p class="ink-3">{food.brand ?? food.alt_name}</p>}
      </div>
      <AmountFields
        food={food}
        value={draft}
        onChange={setDraft}
        big
        inputRef={input}
        onEnter={submit}
        error={bad ? t.amount.notConvertible : tried && !amount && t.amount.tooSmall}
      />
      <AmountChips food={food} value={draft} onPick={setDraft} />
      <Worth nutrients={amount && !bad ? (worth.data?.nutrients ?? null) : null} />
      <button type="submit" class="btn primary wide">
        {t.common.add}
      </button>
    </form>
  );
}

type QuickMacros = { protein_g: number | null; carbs_g: number | null; fat_g: number | null };

function QuickStep(props: { name: string; onAdd: (i: LogItem) => Promise<void> }) {
  const [kcal, setKcal] = useState<number | null>(null);
  const [name, setName] = useState(props.name);
  const [macros, setMacros] = useState<QuickMacros>({ protein_g: null, carbs_g: null, fat_g: null });
  const [tried, setTried] = useState(false);
  return (
    <form
      class="stack"
      onSubmit={(e) => {
        e.preventDefault();
        setTried(true);
        if (kcal) void props.onAdd({ quick: { name: name.trim() || null, kcal, ...macros } });
      }}
    >
      <QuickFields kcal={kcal} setKcal={setKcal} name={name} setName={setName} macros={macros} setMacros={setMacros} tried={tried} autofocus />
      <button type="submit" class="btn primary wide">
        {t.common.add}
      </button>
    </form>
  );
}

export function QuickFields(props: {
  kcal: number | null;
  setKcal: (v: number | null) => void;
  name: string;
  setName: (v: string) => void;
  macros: QuickMacros;
  setMacros: (v: QuickMacros) => void;
  tried: boolean;
  autofocus?: boolean;
}) {
  const hidden = useHidden();
  const { macros } = props;
  return (
    <>
      <EnergyField
        label={t.quick.energy}
        value={props.kcal}
        onChange={props.setKcal}
        min={0}
        max={20000}
        autofocus={props.autofocus}
        error={props.tried && !props.kcal && t.error.field.required}
      />
      <TextField label={t.profile.optional(t.quick.name)} value={props.name} onChange={props.setName} />
      {!hidden.macros && (
        <div class="stack-s">
          <div class="three">
            {(['protein', 'carbs', 'fat'] as const).map((k) => (
              <NumberField
                key={k}
                label={k === 'carbs' ? t.macro.carbsHead : t.macro[k]}
                unit="g"
                value={macros[`${k}_g`]}
                min={0}
                max={2000}
                onChange={(v) => props.setMacros({ ...macros, [`${k}_g`]: v })}
              />
            ))}
          </div>
          <p class="hint">{t.quick.macros}</p>
        </div>
      )}
    </>
  );
}

// A recipe: what goes into the pot on the left, what comes out of it, live, on the right.
import { useEffect, useRef, useState } from 'preact/hooks';
import { fail } from '../actions';
import { RecipeExtraction } from '../ai/RecipeExtraction';
import { aiPreferences } from '../ai/preferences';
import { aiWords } from '../ai/strings';
import { api, type NutrientKey, type RecipeDraft, type RecipePreview } from '../api';
import { NumberField, TextField, focusInvalid } from '../components/Fields';
import { Items, itemAmounts, loadItems, useSum, type Item } from '../components/Items';
import { Grams, Kcal, useHidden } from '../components/figures';
import { Sheet, SheetHead } from '../components/Sheet';
import { toast } from '../components/Toast';
import { asApiError, changed } from '../data';
import { amountText, num } from '../format';
import { t } from '../strings';
import type { RecipeRequest } from '../ui';
import { Discard } from './FoodForm';

export default function RecipeForm(props: { request: RecipeRequest | null; onClose: () => void }) {
  const { request, onClose } = props;
  const [dirty, setDirty] = useState(false);
  const [asking, setAsking] = useState(false);
  useEffect(() => setDirty(false), [request]);
  const guard = () => {
    if (dirty) setAsking(true);
    return dirty;
  };
  return (
    <>
      <Sheet open={request !== null} onClose={onClose} guard={guard} kind="broad" label={request?.food_id == null ? t.recipeForm.newTitle : t.recipeForm.editTitle}>
        {request && <Form key={request.food_id ?? 'new'} request={request} onDirty={() => setDirty(true)} onDone={onClose} onClose={() => guard() || onClose()} />}
      </Sheet>
      <Discard open={asking} onClose={() => setAsking(false)} onGo={onClose} />
    </>
  );
}

function Form(props: { request: RecipeRequest; onDirty: () => void; onDone: () => void; onClose: () => void }) {
  const { request } = props;
  const r = t.recipeForm;
  const form = useRef<HTMLFormElement>(null);
  const [ready, setReady] = useState(request.food_id === null);
  const [name, setName] = useState(request.name ?? '');
  const [items, setItems] = useState<Item[]>([]);
  const [cooked, setCooked] = useState<number | null>(null);
  const [servings, setServings] = useState<number | null>(request.food_id === null ? 4 : null);
  const [tried, setTried] = useState(false);
  const [cycle, setCycle] = useState(false);
  const [busy, setBusy] = useState(false);
  const ai = aiPreferences.use();
  const [extracting, setExtracting] = useState(request.aiText !== undefined && ai.enabled);
  const [extractionText, setExtractionText] = useState(request.aiText ?? '');

  useEffect(() => {
    if (request.food_id === null) return;
    void (async () => {
      try {
        const old = await api.recipe(request.food_id!);
        setItems(await loadItems(old.ingredients));
        setName(old.food.name);
        setCooked(old.cooked_weight_g);
        setServings(old.servings);
        setReady(true);
      } catch (e) {
        fail(e);
        props.onDone();
      }
    })();
  }, []);

  const edit =
    <T,>(f: (v: T) => void) =>
    (v: T) => {
      props.onDirty();
      setCycle(false);
      f(v);
    };
  const draft: RecipeDraft = { food_id: request.food_id, name: name.trim(), ingredients: itemAmounts(items), cooked_weight_g: cooked, servings: servings && servings > 0 ? servings : 1 };
  const sum = useSum(draft).data;
  const complete = draft.ingredients.length === items.length;

  const save = async (choose = true) => {
    if (busy) return;
    setTried(true);
    if (!draft.name || !items.length || !complete || !servings || servings < 0.1 || servings > 1000 || form.current?.querySelector('[aria-invalid="true"]')) {
      requestAnimationFrame(() => focusInvalid(form.current));
      return;
    }
    setBusy(true);
    try {
      const saved = await api.saveRecipe(draft);
      changed();
      toast(t.foodForm.saved(saved.food.name));
      props.onDone();
      if (choose) request.onSaved?.(saved.food);
    } catch (e) {
      const err = asApiError(e);
      // The only thing about a filled-in recipe the engine refuses: containing itself.
      if (err.code === 'validation' && err.details.fields?.some((f) => f.field.startsWith('recipe.ingredients'))) setCycle(true);
      else fail(e);
    } finally {
      setBusy(false);
    }
  };

  if (extracting) return (
    <>
      <SheetHead title={aiWords().title} onClose={props.onClose} />
      <RecipeExtraction initialText={extractionText} onDirty={props.onDirty} saveDirect={request.aiText !== undefined && request.food_id === null && items.length === 0}
        onBack={() => { setExtracting(false); setExtractionText(''); }}
        onLog={request.onLog ? async (items) => {
          const ok = await request.onLog!(items);
          if (ok) props.onDone();
          return ok;
        } : undefined}
        onApply={async (confirmed, selection) => {
          if (request.aiText !== undefined && request.food_id === null && !items.length && selection.name) {
            const saved = await api.saveRecipe({ food_id: null, name: selection.name, ingredients: itemAmounts(confirmed),
              cooked_weight_g: selection.weight, servings: 1 });
            changed();
            toast(t.foodForm.saved(saved.food.name));
            props.onDone();
            request.onSaved?.(saved.food);
            return;
          }
          edit(setItems)([...items, ...confirmed]);
          if (selection.name) setName(selection.name);
          if (selection.weight && !items.length) setCooked(selection.weight);
          if (!items.length) setServings(1);
          setExtracting(false);
          setExtractionText('');
        }} />
    </>
  );

  return (
    <>
      <SheetHead title={request.food_id === null ? r.newTitle : r.editTitle} onClose={props.onClose} />
      {ready && (
        <form
          ref={form}
          class="sheet-form"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <div class="sheet-body recipe-form">
            <div class="stack">
              <TextField label={r.name} value={name} onChange={edit(setName)} autofocus={!name} error={tried && !draft.name && t.error.field.required} />
              <NumberField label={r.servings} hint={r.servingsHint} value={servings} onChange={edit(setServings)} decimals={1} min={0.1} max={1000} error={tried && !servings && t.error.field.required} />
              <fieldset>
                <legend class="t-head">{r.ingredients}</legend>
                {ai.enabled && <button type="button" class="btn ai-recipe-button" onClick={() => setExtracting(true)}>{aiWords().action}</button>}
                <Items
                  items={items}
                  onChange={edit(setItems)}
                  searchLabel={r.searchIngredient}
                  empty={r.empty}
                  kcal={sum?.ingredients.map((i) => i.nutrients.kcal) ?? []}
                  tried={tried}
                  error={cycle ? r.cycle : tried && !items.length && r.needOne}
                />
              </fieldset>
              <details class="entry-weight" open={request.food_id !== null && cooked !== null || undefined}>
                <summary>{r.weightToggle}</summary>
                <NumberField label={t.profile.optional(r.cooked)} hint={r.cookedHint} unit="g" grouped value={cooked} onChange={edit(setCooked)} />
              </details>
            </div>
            {items.length > 0 && <Result sum={sum} cooked={cooked} />}
          </div>
          <footer class="sheet-foot recipe-save">
            {request.diary && <button type="button" class="btn" disabled={busy} onClick={() => void save(false)}>{r.saveOnly}</button>}
            <button type="submit" class="btn primary wide" disabled={busy}>
              {request.diary ? r.saveChoose : t.common.save}
            </button>
          </footer>
        </form>
      )}
    </>
  );
}

const NAMED: NutrientKey[] = ['protein_g', 'carbs_g', 'fat_g', 'saturated_g', 'sugars_g', 'fibre_g', 'salt_g'];

function Result(props: { sum: RecipePreview | undefined; cooked: number | null }) {
  const { sum } = props;
  const r = t.recipeForm;
  const hidden = useHidden();
  const g = (v: number) => amountText({ quantity: Math.round(v), unit: 'g', portion_id: null }, null);
  const missing = sum ? NAMED.filter((k) => sum.missing[k]) : [];
  return (
    <aside class="recipe-result">
      <div class="stack-s">
        <table class="ruled small">
          <tbody>
            {(
              [
                [r.perServing, sum?.per_serving],
                [r.per100, sum?.per_100g],
                [r.whole, sum?.total],
              ] as const
            ).map(
              ([label, n]) =>
                !(hidden.calories && hidden.macros) &&
                (n || label !== r.per100) && (
                  <tr key={label}>
                    <th scope="row">
                      {label}
                      {!hidden.macros && n && (
                        <span class="ink-3 t-small">
                          {t.macro.short.protein} <Grams v={n.protein_g} /> {t.macro.short.carbs} <Grams v={n.carbs_g} /> {t.macro.short.fat} <Grams v={n.fat_g} />
                        </span>
                      )}
                    </th>
                    {!hidden.calories && <td class="num">{n ? <Kcal v={n.kcal} unit /> : t.common.none}</td>}
                  </tr>
                ),
            )}
            {sum?.yield_factor != null && sum.raw_weight_g !== null && (
              <tr>
                <th scope="row">
                  {r.yield}
                  <span class="ink-3 t-small">{r.yieldHint(g(sum.raw_weight_g))}</span>
                </th>
                <td class="num">{num(sum.yield_factor, 2)}</td>
              </tr>
            )}
          </tbody>
        </table>
        {props.cooked === null && <p class="hint">{r.noWeight}</p>}
        {missing.map((k) => (
          <p class="hint" key={k}>
            {r.missing(t.nutrientAlone[k] ?? t.nutrient[k], sum!.missing[k]!)}
          </p>
        ))}
      </div>
    </aside>
  );
}

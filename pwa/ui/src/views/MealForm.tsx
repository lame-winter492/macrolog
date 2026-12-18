// A saved meal: several foods that are logged together.
import { useEffect, useRef, useState } from 'preact/hooks';
import { fail } from '../actions';
import { api } from '../api';
import { TextField, focusInvalid } from '../components/Fields';
import { Items, itemAmounts, loadItems, useSum, type Item } from '../components/Items';
import { Worth } from '../components/AmountEditor';
import { Sheet, SheetHead } from '../components/Sheet';
import { toast } from '../components/Toast';
import { changed } from '../data';
import { navigate } from '../router';
import { t } from '../strings';
import { Discard } from './FoodForm';

export function MealForm(props: { request: { id: number | null } | null; onClose: () => void }) {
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
      <Sheet open={request !== null} onClose={onClose} guard={guard} kind="form" label={request?.id == null ? t.mealForm.newTitle : t.mealForm.editTitle}>
        {request && <Form key={request.id ?? 'new'} id={request.id} onDirty={() => setDirty(true)} onDone={onClose} onClose={() => guard() || onClose()} />}
      </Sheet>
      <Discard open={asking} onClose={() => setAsking(false)} onGo={onClose} />
    </>
  );
}

function Form(props: { id: number | null; onDirty: () => void; onDone: () => void; onClose: () => void }) {
  const m = t.mealForm;
  const form = useRef<HTMLFormElement>(null);
  const [ready, setReady] = useState(props.id === null);
  const [name, setName] = useState('');
  const [items, setItems] = useState<Item[]>([]);
  const [tried, setTried] = useState(false);
  useEffect(() => {
    if (props.id === null) return;
    void (async () => {
      try {
        const old = (await api.savedMeals()).find((x) => x.id === props.id);
        if (!old) return props.onDone();
        setItems(await loadItems(old.items));
        setName(old.name);
        setReady(true);
      } catch (e) {
        fail(e);
        props.onDone();
      }
    })();
  }, []);
  const list = itemAmounts(items);
  // A meal adds up like a recipe for one.
  const sum = useSum({ food_id: null, name: '', ingredients: list, cooked_weight_g: null, servings: 1 }).data;

  const save = async () => {
    setTried(true);
    if (!name.trim() || !items.length || list.length !== items.length) {
      requestAnimationFrame(() => focusInvalid(form.current));
      return;
    }
    try {
      const saved = await api.saveMeal({ id: props.id, name: name.trim(), items: list });
      changed();
      toast(t.foodForm.saved(saved.name));
      props.onDone();
      navigate(`/meals/${saved.id}`);
    } catch (e) {
      fail(e);
    }
  };
  return (
    <>
      <SheetHead title={props.id === null ? m.newTitle : m.editTitle} onClose={props.onClose} />
      {ready && (
        <form
          ref={form}
          class="sheet-form"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <div class="sheet-body stack">
            <TextField
              label={m.name}
              value={name}
              onChange={(v) => {
                props.onDirty();
                setName(v);
              }}
              autofocus={!name}
              error={tried && !name.trim() && t.error.field.required}
            />
            <fieldset>
              <legend class="t-head">{m.items}</legend>
              <Items
                items={items}
                onChange={(v) => {
                  props.onDirty();
                  setItems(v);
                }}
                searchLabel={m.add}
                empty={m.empty}
                kcal={sum?.ingredients.map((i) => i.nutrients.kcal) ?? []}
                tried={tried}
                error={tried && !items.length && m.needOne}
              />
            </fieldset>
            {sum && (
              <div class="meal-sum">
                <Worth nutrients={sum.total} />
              </div>
            )}
          </div>
          <footer class="sheet-foot">
            <button type="submit" class="btn primary wide">
              {t.common.save}
            </button>
          </footer>
        </form>
      )}
    </>
  );
}

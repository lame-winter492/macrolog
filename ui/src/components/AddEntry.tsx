import type { ComponentChildren } from 'preact';
import { useEffect, useMemo, useState } from 'preact/hooks';
import { api, type Food, type Meal, type Unit } from '../api';
import {
  basisLabel,
  defaultQuantity,
  errorText,
  grams,
  kcal,
  macrosFor,
  MEALS,
  prettyDate,
  unitLabel,
  unitsFor,
} from '../util';
import { resolveCode } from './codes';
import { FoodForm } from './FoodForm';
import { Modal } from './Modal';
import { Scanner } from './Scanner';

type Step =
  | { s: 'pick' }
  | { s: 'scan' }
  | { s: 'looking' }
  | { s: 'form'; initial: Partial<Food>; note?: string }
  | { s: 'amount'; food: Food };

/** Pick (or scan, or create) a food, choose an amount, and log it. */
export function AddEntry(props: { date: string; meal: Meal; onClose: () => void; onLogged: () => void }) {
  const [step, setStep] = useState<Step>({ s: 'pick' });
  const [meal, setMeal] = useState<Meal>(props.meal);
  const mealName = MEALS.find((m) => m.id === meal)!.label;

  const onCode = async (code: string) => {
    setStep({ s: 'looking' });
    try {
      const r = await resolveCode(code);
      setStep(r.kind === 'local' ? { s: 'amount', food: r.food } : { s: 'form', initial: r.food, note: r.note });
    } catch (e) {
      setStep({ s: 'form', initial: { barcode: code }, note: errorText(e) });
    }
  };

  const title =
    step.s === 'form' ? (step.initial.id ? 'Edit food' : 'New food') : `Add to ${mealName.toLowerCase()} · ${prettyDate(props.date)}`;

  return (
    <Modal title={title} onClose={props.onClose} wide={step.s === 'form'}>
      {step.s === 'pick' && (
        <FoodPicker
          onPick={(food) => setStep({ s: 'amount', food })}
          onScan={() => setStep({ s: 'scan' })}
          onNew={(name) => setStep({ s: 'form', initial: { name } })}
        />
      )}
      {step.s === 'scan' && <Scanner onCode={onCode} onCancel={() => setStep({ s: 'pick' })} />}
      {step.s === 'looking' && <p class="hint center">Looking up code…</p>}
      {step.s === 'form' && (
        <FoodForm
          initial={step.initial}
          note={step.note}
          saveLabel="Save and continue"
          onSaved={(food) => setStep({ s: 'amount', food })}
          onCancel={() => setStep({ s: 'pick' })}
        />
      )}
      {step.s === 'amount' && (
        <AmountStep
          food={step.food}
          meal={meal}
          setMeal={setMeal}
          onBack={() => setStep({ s: 'pick' })}
          onSubmit={async (quantity, unit) => {
            await api.logEntry({ date: props.date, meal, food_id: step.food.id!, quantity, unit });
            props.onLogged();
            props.onClose();
          }}
        />
      )}
    </Modal>
  );
}

function FoodPicker(props: { onPick: (f: Food) => void; onScan: () => void; onNew: (name: string) => void }) {
  const [foods, setFoods] = useState<Food[] | null>(null);
  const [q, setQ] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    api.listFoods().then(setFoods, (e) => setError(errorText(e)));
  }, []);
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    if (!foods) return [];
    if (!t) return foods;
    return foods.filter((f) => `${f.name} ${f.brand ?? ''} ${f.barcode ?? ''}`.toLowerCase().includes(t));
  }, [foods, q]);

  return (
    <div class="picker">
      <div class="row">
        <input
          class="grow"
          type="search"
          placeholder="Search your foods"
          value={q}
          onInput={(e) => setQ(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && shown[0]) {
              e.preventDefault(); // otherwise the same Enter submits the amount form that opens next
              props.onPick(shown[0]);
            }
          }}
          autoFocus
        />
        <button class="btn" onClick={props.onScan}>
          Scan code
        </button>
      </div>
      {error && <p class="error">{error}</p>}
      <ul class="food-list">
        {shown.map((f) => (
          <li>
            <button class="food-row" onClick={() => props.onPick(f)}>
              <span class="food-name">
                {f.name}
                {f.brand && <small> · {f.brand}</small>}
              </span>
              <span class="food-meta">
                {kcal(f.kcal)} kcal {basisLabel(f)}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {foods && shown.length === 0 && (
        <p class="hint center">{foods.length === 0 ? 'Your food list is empty. Add your first food.' : 'No match in your foods.'}</p>
      )}
      <button class="btn ghost full" onClick={() => props.onNew(q.trim())}>
        + New food{q.trim() ? ` “${q.trim()}”` : ''}
      </button>
    </div>
  );
}

export function AmountStep(props: {
  food: Food;
  meal: Meal;
  setMeal: (m: Meal) => void;
  onBack?: () => void;
  onSubmit: (quantity: number, unit: Unit) => Promise<void>;
  initial?: { quantity: number; unit: Unit };
  submitLabel?: string;
  extra?: ComponentChildren;
}) {
  const f = props.food;
  const units = unitsFor(f);
  const [unit, setUnit] = useState<Unit>(props.initial?.unit && units.includes(props.initial.unit) ? props.initial.unit : units[0]);
  const [qty, setQty] = useState(String(props.initial?.quantity ?? defaultQuantity(f, unit)));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const q = parseFloat(qty.replace(',', '.'));
  const m = macrosFor(f, q, unit);

  const submit = async (e: Event) => {
    e.preventDefault();
    if (!(q > 0)) return setError('Enter an amount above 0.');
    setBusy(true);
    setError('');
    try {
      await props.onSubmit(q, unit);
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };

  return (
    <form class="amount" onSubmit={submit}>
      <div class="amount-food">
        <strong>{f.name}</strong>
        {f.brand && <span> · {f.brand}</span>}
        <div class="hint">
          {kcal(f.kcal)} kcal · P {grams(f.protein)} · C {grams(f.carbs)} · F {grams(f.fat)} {basisLabel(f)}
        </div>
      </div>
      <div class="row">
        <label class="field grow">
          <span>Amount</span>
          <input inputMode="decimal" value={qty} onInput={(e) => setQty(e.currentTarget.value)} autoFocus onFocus={(e) => e.currentTarget.select()} />
        </label>
        <label class="field">
          <span>Unit</span>
          <select
            value={unit}
            onChange={(e) => {
              const u = e.currentTarget.value as Unit;
              setUnit(u);
              setQty(String(defaultQuantity(f, u)));
            }}
          >
            {units.map((u) => (
              <option value={u}>{u === 'g' ? 'grams' : unitLabel(u, f, 2).replace('× ', '')}</option>
            ))}
          </select>
        </label>
        <label class="field">
          <span>Meal</span>
          <select value={props.meal} onChange={(e) => props.setMeal(e.currentTarget.value as Meal)}>
            {MEALS.map((x) => (
              <option value={x.id}>{x.label}</option>
            ))}
          </select>
        </label>
      </div>
      <div class="preview">
        <div>
          <b>{m ? kcal(m.kcal) : '–'}</b>
          <span>kcal</span>
        </div>
        <div>
          <b class="protein-text">{m ? grams(m.protein) : '–'}</b>
          <span>protein</span>
        </div>
        <div>
          <b class="carbs-text">{m ? grams(m.carbs) : '–'}</b>
          <span>carbs</span>
        </div>
        <div>
          <b class="fat-text">{m ? grams(m.fat) : '–'}</b>
          <span>fat</span>
        </div>
      </div>
      {error && <p class="error">{error}</p>}
      <div class="row between">
        <div>{props.extra}</div>
        <div class="row">
          {props.onBack && (
            <button type="button" class="btn ghost" onClick={props.onBack}>
              Back
            </button>
          )}
          <button type="submit" class="btn primary" disabled={busy || !m}>
            {props.submitLabel ?? 'Add'}
          </button>
        </div>
      </div>
    </form>
  );
}

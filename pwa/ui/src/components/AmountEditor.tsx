// Choosing how much of a food: a number, a unit the food can be measured in, common amounts, and
// what it comes to while you type.
import { useRef } from 'preact/hooks';
import type { ComponentChildren, RefObject } from 'preact';
import { api, type Amount, type Food, type Nutrients, type Unit } from '../api';
import { useDebounced, useQuery } from '../data';
import { amountText, unitName } from '../format';
import { t } from '../strings';
import { NumberField, Select } from './Fields';
import { Grams, Kcal, useHidden } from './figures';

export interface AmountDraft {
  quantity: number | null;
  unit: Unit;
  portion_id: number | null;
}
const counted = (u: Unit) => u === 'portion' || u === 'serving';
export const asAmount = (d: AmountDraft): Amount | null => (d.quantity !== null && d.quantity > 0 ? (d as Amount) : null);
export const startAmount = (f: Food): AmountDraft => ({ ...f.suggested.amount });

type UnitFood = Pick<Food, 'units' | 'portions' | 'serving_label' | 'serving_size' | 'measure'>;
const sized = (label: string, size: number | null, measure: 'g' | 'ml') =>
  size === null ? label : `${label}, ${amountText({ quantity: size, unit: measure, portion_id: null }, null)}`;
interface UnitOption {
  value: string;
  label: string;
  unit: Unit;
  portion_id: number | null;
}
export function unitOptions(f: UnitFood): UnitOption[] {
  return f.units.flatMap((unit): UnitOption[] => {
    if (unit === 'portion')
      return f.portions.map((p) => ({ value: `portion:${p.id}`, label: sized(p.label, p.size, f.measure), unit, portion_id: p.id }));
    if (unit === 'serving') {
      const name = f.serving_label ?? t.unit.serving;
      return [{ value: unit, label: sized(name, f.serving_size, f.measure), unit, portion_id: null }];
    }
    return [{ value: unit, label: unitName(unit), unit, portion_id: null }];
  });
}
const keyOf = (d: { unit: Unit; portion_id: number | null }) => (d.unit === 'portion' ? `portion:${d.portion_id}` : d.unit);

/** The number and its unit side by side. */
export function AmountFields(props: {
  food: UnitFood;
  value: AmountDraft;
  onChange: (d: AmountDraft) => void;
  label?: string;
  quiet?: boolean;
  big?: boolean;
  error?: ComponentChildren;
  autofocus?: boolean;
  inputRef?: RefObject<HTMLInputElement | null>;
  onEnter?: () => void;
}) {
  const { food, value } = props;
  const typed = useRef<AmountDraft | null>(null);
  const options = unitOptions(food);
  return (
    <div class={props.big ? 'amount-fields big' : 'amount-fields'}>
      <NumberField
        label={props.label ?? t.today.amount}
        quietLabel={props.quiet}
        value={value.quantity}
        onChange={(quantity) => {
          typed.current = { ...value, quantity };
          props.onChange(typed.current);
        }}
        error={props.error}
        autofocus={props.autofocus}
        inputRef={props.inputRef}
        onEnter={props.onEnter}
      />
      <Select
        label={t.common.unit}
        quietLabel={props.quiet}
        value={keyOf(value)}
        options={options}
        onChange={(key) => {
          const o = options.find((x) => x.value === key)!;
          // A typed number belongs to the user: 500 then ml must still be 500 ml.
          // Untouched suggestions don't silently become a new guessed amount.
          const explicit = typed.current !== null && typed.current.quantity === value.quantity && keyOf(typed.current) === keyOf(value);
          const quantity = explicit || counted(o.unit) === counted(value.unit) ? value.quantity : null;
          const next = { quantity, unit: o.unit, portion_id: o.portion_id };
          typed.current = explicit ? next : null;
          props.onChange(next);
        }}
      />
    </div>
  );
}

/** Portions with their weight, and the amount used last. */
export function AmountChips(props: { food: Food; value: AmountDraft; onPick: (d: AmountDraft) => void }) {
  const { food, value } = props;
  const chips = unitOptions(food)
    .filter((o) => counted(o.unit))
    .map((o) => ({ label: o.label, d: { quantity: 1, unit: o.unit, portion_id: o.portion_id } }));
  const last = food.suggested.amount;
  if (food.saved && !(counted(last.unit) && last.quantity === 1))
    chips.push({ label: amountText(last, food.suggested.amount_label), d: { ...last } });
  if (!chips.some((c) => counted(c.d.unit))) return null;
  return (
    <div class="amount-chips" role="group" aria-label={t.amount.chips}>
      {chips.map((c) => {
        const on = keyOf(c.d) === keyOf(value) && c.d.quantity === value.quantity;
        return (
          <button key={c.label} type="button" class={on ? 'on' : undefined} aria-pressed={on} onClick={() => props.onPick(c.d)}>
            {c.label}
          </button>
        );
      })}
    </div>
  );
}

/** Only show nutrition for the quantity and unit that are currently visible. */
export function usePreview(of: { food_id: number } | { entry_id: number; use_current_values?: boolean } | null, amount: Amount | null) {
  const key = of && amount ? JSON.stringify([of, amount.quantity, amount.unit, amount.portion_id]) : null;
  const settled = useDebounced(key, 80);
  const query = useQuery(settled && `preview:${settled}`, () => {
    const [o, quantity, unit, portion_id] = JSON.parse(settled!);
    return api.previewEntry({ ...o, amount: { quantity, unit, portion_id } });
  });
  const current = key !== null && query.key === `preview:${key}`;
  return current ? query : { ...query, data: undefined, error: null };
}

/** Nutrition for the selected amount. */
export function Worth(props: { nutrients: Nutrients | null }) {
  const n = props.nutrients;
  const hidden = useHidden();
  return (
    <div class="worth">

      {!(hidden.calories && hidden.macros) && (
        <dl>
          {!hidden.calories && (
            <div class="energy">
              <dt class="sr">{t.nutrient.kcal}</dt>
              <dd class="t-large">{n ? <Kcal v={n.kcal} unit /> : t.common.none}</dd>
            </div>
          )}
          {!hidden.macros &&
            (['protein', 'carbs', 'fat'] as const).map((m) => (
              <div key={m}>
                <dt>{m === 'carbs' ? t.macro.carbsHead : t.macro[m]}</dt>
                <dd>{n ? <Grams v={n[`${m}_g`]} unit /> : t.common.none}</dd>
              </div>
            ))}
        </dl>
      )}
    </div>
  );
}

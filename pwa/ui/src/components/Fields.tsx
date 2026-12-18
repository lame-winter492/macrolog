import type { ComponentChildren, RefObject } from 'preact';
import { useEffect, useId, useRef, useState } from 'preact/hooks';
import type { DiaryDate } from '../api';
import { getSettings, useToday } from '../data';
import { addDays, addMonths, dateText, dayNumber, firstOfMonth, monthYear, startOfWeek, weekday, weekdayShort, dayMonth } from '../dates';
import {
  fieldText, fromEnergy, fromFeet, fromStones, fromWeight, energyUnit, num, parseNumber, toEnergy, toFeet, toStones, toWeight, unitPrefs, weightUnit,
} from '../format';
import { t } from '../strings';
import { inMobileUI } from '../pwa';
import { Icon } from './Icon';
import { place } from './Menu';

interface Common {
  label: string;
  /** The label is read out but not drawn, because something next to the field already says it. */
  quietLabel?: boolean;
  hint?: ComponentChildren;
  error?: ComponentChildren;
}

function Wrap(props: Common & { id: string; children: ComponentChildren; class?: string }) {
  return (
    <div class={props.class ? `field ${props.class}` : 'field'}>
      <label class={props.quietLabel ? 'sr' : 'label'} for={props.id}>
        {props.label}
      </label>
      {props.children}
      {props.error ? (
        <div class="error" id={`${props.id}-e`}>
          <Icon name="exclamationmark.triangle" size={16} />
          <span>{props.error}</span>
        </div>
      ) : (
        props.hint && (
          <div class="hint" id={`${props.id}-h`}>
            {props.hint}
          </div>
        )
      )}
    </div>
  );
}
const describes = (id: string, p: Common) => (p.error ? `${id}-e` : p.hint ? `${id}-h` : undefined);

export function TextField(
  props: Common & {
    value: string;
    onChange: (v: string) => void;
    placeholder?: string;
    autofocus?: boolean;
    maxLength?: number;
    name?: string;
    end?: ComponentChildren;
    inputRef?: RefObject<HTMLInputElement | null>;
    onKeyDown?: (e: KeyboardEvent) => void;
    /** A search field: the magnifier in front, a clear button, and the arrow keys' way into the list. */
    search?: boolean;
    class?: string;
  },
) {
  const id = useId();
  return (
    <Wrap {...props} id={id}>
      <div class={`box${props.error ? ' bad' : ''}${props.search ? ' search' : ''}`}>
        {props.search && <Icon name="magnifyingglass" size={16} />}
        <input
          id={id}
          ref={props.inputRef}
          type="text"
          data-search={props.search ? '' : undefined}
          autocomplete="off"
          spellcheck={false}
          data-field={props.name}
          value={props.value}
          placeholder={props.placeholder}
          maxLength={props.maxLength ?? 200}
          autofocus={props.autofocus && !inMobileUI()}
          aria-invalid={props.error ? 'true' : undefined}
          aria-describedby={describes(id, props)}
          onInput={(e) => props.onChange(e.currentTarget.value)}
          onKeyDown={props.onKeyDown}
        />
        {props.search && props.value && (
          <button
            type="button"
            class="ib small"
            aria-label={t.add.clear}
            onClick={(e) => {
              props.onChange('');
              e.currentTarget.closest('.box')!.querySelector('input')!.focus({ preventScroll: true });
            }}
          >
            <Icon name="xmark" size={12} />
          </button>
        )}
        {props.end}
      </div>
    </Wrap>
  );
}

export interface NumberProps extends Common {
  value: number | null;
  onChange: (v: number | null) => void;
  unit?: string;
  /** Whole-number fields: digits in threes are thousands, see parseNumber. */
  grouped?: boolean;
  decimals?: number;
  min?: number;
  max?: number;
  placeholder?: string;
  autofocus?: boolean;
  name?: string;
  class?: string;
  inputRef?: RefObject<HTMLInputElement | null>;
  onEnter?: () => void;
}

/** Comma and point are both decimal signs. After leaving the field it shows how it was read. */
export function NumberField(props: NumberProps) {
  const id = useId();
  const decimals = props.decimals ?? (props.grouped ? 0 : 2);
  const show = (n: number | null) => fieldText(n, props.grouped, decimals);
  const [text, setText] = useState(() => show(props.value));
  const last = useRef(props.value);
  const read = parseNumber(text, props.grouped);
  const isBad = Number.isNaN(read);

  // A value that came from outside replaces the text; our own echo doesn't.
  if (!Object.is(last.current, props.value)) {
    last.current = props.value;
    if (props.value !== (isBad ? null : read)) setText(show(props.value));
  }
  const put = (s: string) => {
    setText(s);
    const n = parseNumber(s, props.grouped);
    const v = Number.isNaN(n) ? null : n;
    last.current = v;
    props.onChange(v);
  };
  const outside =
    !isBad && read !== null && ((props.min !== undefined && read < props.min) || (props.max !== undefined && read > props.max));
  const error =
    props.error ||
    (isBad && text.trim().length > 1 && t.error.notNumber(text.trim())) ||
    (outside && props.min !== undefined && props.max !== undefined && t.error.between(num(props.min, 2), num(props.max, 2)));
  const step = (by: number) => {
    const n = Math.max(props.min ?? 0, Math.round(((read && !isBad ? read : 0) + by) * 1e6) / 1e6);
    put(show(n));
  };
  return (
    <Wrap {...props} error={error} id={id}>
      <div class={`box${props.unit ? ' has-unit' : ''}${error ? ' bad' : ''}`}>
        <input
          id={id}
          ref={props.inputRef}
          type="text"
          inputmode="decimal"
          autocomplete="off"
          data-field={props.name}
          value={text}
          placeholder={props.placeholder}
          autofocus={props.autofocus && !inMobileUI()}
          aria-invalid={isBad || outside || props.error ? 'true' : undefined}
          aria-describedby={describes(id, { ...props, error })}
          onInput={(e) => put(e.currentTarget.value)}
          onBlur={() => !isBad && setText(show(read))}
          onKeyDown={(e) => {
            if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
              e.preventDefault();
              step((e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 10 : 1));
            } else if (e.key === 'Enter' && props.onEnter) {
              e.preventDefault();
              props.onEnter();
            }
          }}
        />
        {props.unit && (
          <span class="unit" aria-hidden="true">
            {props.unit}
          </span>
        )}
      </div>
    </Wrap>
  );
}

/** Energy in the unit the app shows; the value is always kcal. */
export function EnergyField(props: Omit<NumberProps, 'unit' | 'grouped'>) {
  return (
    <NumberField
      {...props}
      grouped
      unit={energyUnit()}
      value={props.value === null ? null : Math.round(toEnergy(props.value) * 1e6) / 1e6}
      min={props.min === undefined ? undefined : Math.round(toEnergy(props.min))}
      max={props.max === undefined ? undefined : Math.round(toEnergy(props.max))}
      onChange={(v) => props.onChange(v === null ? null : fromEnergy(v))}
    />
  );
}

/** Two numbers that make one value: stones and pounds, feet and inches. */
function TwoFields(
  props: Common & {
    parts: [number, number] | null;
    units: [string, string];
    onChange: (a: number, b: number) => void;
    onEmpty: () => void;
    name?: string;
    autofocus?: boolean;
    class?: string;
  },
) {
  const [a, setA] = useState<number | null>(props.parts?.[0] ?? null);
  const [b, setB] = useState<number | null>(props.parts?.[1] ?? null);
  const put = (x: number | null, y: number | null) => {
    setA(x);
    setB(y);
    if (x === null) props.onEmpty();
    else props.onChange(x, y ?? 0);
  };
  return (
    <div class={props.class ? `field ${props.class}` : 'field'} role="group" aria-label={props.label}>
      <span class={props.quietLabel ? 'sr' : 'label'}>{props.label}</span>
      <div class="pair">
        <NumberField label={props.units[0]} quietLabel unit={props.units[0]} value={a} decimals={0} onChange={(v) => put(v, b)} name={props.name} autofocus={props.autofocus} />
        <NumberField label={props.units[1]} quietLabel unit={props.units[1]} value={b} decimals={1} onChange={(v) => put(a, v)} />
      </div>
      {props.error ? <div class="error">{props.error}</div> : props.hint && <div class="hint">{props.hint}</div>}
    </div>
  );
}

type BodyProps = Common & {
  value: number | null;
  onChange: (v: number | null) => void;
  min?: number;
  max?: number;
  name?: string;
  autofocus?: boolean;
  onEnter?: () => void;
  class?: string;
  placeholder?: string;
};
/** Body weight, always in kg outside. */
export function WeightField(props: BodyProps) {
  if (unitPrefs().weight_unit === 'st') {
    const p = props.value === null ? null : toStones(props.value);
    return (
      <TwoFields {...props} parts={p && [p.st, p.lb]} units={['st', 'lb']} onChange={(a, b) => props.onChange(fromStones(a, b))} onEmpty={() => props.onChange(null)} />
    );
  }
  return (
    <NumberField
      {...props}
      unit={weightUnit()}
      decimals={1}
      value={props.value === null ? null : Math.round(toWeight(props.value) * 100) / 100}
      min={props.min === undefined ? undefined : Math.ceil(toWeight(props.min))}
      max={props.max === undefined ? undefined : Math.floor(toWeight(props.max))}
      onChange={(v) => props.onChange(v === null ? null : fromWeight(v))}
    />
  );
}
/** Height, always in cm outside. */
export function HeightField(props: BodyProps) {
  if (unitPrefs().height_unit === 'ft') {
    const p = props.value === null ? null : toFeet(props.value);
    return (
      <TwoFields {...props} parts={p && [p.ft, p.inch]} units={['ft', 'in']} onChange={(a, b) => props.onChange(fromFeet(a, b))} onEmpty={() => props.onChange(null)} />
    );
  }
  return <NumberField {...props} unit="cm" decimals={1} />;
}

export function Select<V extends string | number>(
  props: Common & {
    value: V;
    options: { value: V; label: string }[];
    onChange: (v: V) => void;
    name?: string;
    class?: string;
  },
) {
  const id = useId();
  return (
    <Wrap {...props} id={id}>
      <div class={props.error ? 'box select bad' : 'box select'}>
        <select
          id={id}
          data-field={props.name}
          value={String(props.value)}
          aria-describedby={describes(id, props)}
          onChange={(e) => {
            const o = props.options[e.currentTarget.selectedIndex];
            if (o) props.onChange(o.value);
          }}
        >
          {props.options.map((o) => (
            <option key={String(o.value)} value={String(o.value)} selected={o.value === props.value}>
              {o.label}
            </option>
          ))}
        </select>
        <Icon name="chevron.down" size={14} />
      </div>
    </Wrap>
  );
}

export function Check(props: { checked: boolean; onChange: (v: boolean) => void; label: ComponentChildren; hint?: ComponentChildren; name?: string }) {
  return (
    <label class="check">
      <input type="checkbox" data-field={props.name} checked={props.checked} onChange={(e) => props.onChange(e.currentTarget.checked)} />
      <span>
        {props.label}
        {props.hint && <span class="hint">{props.hint}</span>}
      </span>
    </label>
  );
}

/** One of a few short words. */
export function Segments<V extends string | number>(props: {
  label: string;
  quietLabel?: boolean;
  value: V | null;
  options: { value: V; label: string }[];
  onChange: (v: V) => void;
  class?: string;
}) {
  const id = useId();
  return (
    <fieldset class={props.class}>
      <legend class={props.quietLabel ? 'sr' : 'legend'}>{props.label}</legend>
      <div class="segments">
        {props.options.map((o) => (
          <label key={String(o.value)}>
            <input type="radio" name={id} checked={props.value === o.value} onChange={() => props.onChange(o.value)} />
            <span>{o.label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** One of a few that need a line of explanation. */
export function Choices<V extends string | number>(props: {
  label: string;
  quietLabel?: boolean;
  value: V | null;
  options: { value: V; label: string; hint?: string; side?: ComponentChildren }[];
  onChange: (v: V) => void;
}) {
  const id = useId();
  return (
    <fieldset>
      <legend class={props.quietLabel ? 'sr' : 'legend'}>{props.label}</legend>
      <div class="choices">
        {props.options.map((o) => (
          <label key={String(o.value)}>
            <input type="radio" name={id} checked={props.value === o.value} onChange={() => props.onChange(o.value)} />
            <span class="what">
              <b>{o.label}</b>
              {o.hint && <small>{o.hint}</small>}
            </span>
            {o.side && <span class="side">{o.side}</span>}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

// ---- dates ----

/** A month to pick a day from. The browser's own picker speaks the system's language, not the app's. */
export function Calendar(props: { value: DiaryDate; onPick: (d: DiaryDate) => void; max?: DiaryDate }) {
  const today = useToday();
  const box = useRef<HTMLDivElement>(null);
  const [month, setMonth] = useState(firstOfMonth(props.value));
  const [cursor, setCursor] = useState(props.value);
  const moving = useRef(true);
  const start = getSettings().week_start;

  useEffect(() => {
    // Waits a frame: a popover can't take focus before it is placed.
    if (moving.current) requestAnimationFrame(() => box.current?.querySelector<HTMLElement>(`[data-day="${cursor}"]`)?.focus());
    moving.current = false;
  }, [cursor, month]);

  const go = (d: DiaryDate) => {
    moving.current = true;
    setCursor(d);
    setMonth(firstOfMonth(d));
  };
  const first = startOfWeek(month, start);
  const days = Array.from({ length: 42 }, (_, i) => addDays(first, i));
  return (
    <div
      ref={box}
      onKeyDown={(e) => {
        const by = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
        if (by && (e.target as HTMLElement).dataset.day) {
          e.preventDefault();
          e.stopPropagation();
          const d = addDays(cursor, by);
          if (!props.max || d <= props.max) go(d);
        } else if (e.key === 'PageUp' || e.key === 'PageDown') {
          e.preventDefault();
          go(addMonths(month, e.key === 'PageUp' ? -1 : 1));
        }
      }}
    >
      <div class="head">
        <button type="button" class="ib small" aria-label={t.trends.previousMonth} onClick={() => setMonth(addMonths(month, -1))}>
          <Icon name="chevron.left" size={14} />
        </button>
        <b aria-live="polite">{monthYear(month)}</b>
        <button type="button" class="ib small" aria-label={t.trends.nextMonth} onClick={() => setMonth(addMonths(month, 1))}>
          <Icon name="chevron.right" size={14} />
        </button>
      </div>
      <div class="grid">
        {days.slice(0, 7).map((d) => (
          <span key={d} aria-hidden="true">
            {weekdayShort(d)}
          </span>
        ))}
        {days.map((d) => (
          <button
            key={d}
            type="button"
            data-day={d}
            tabIndex={d === cursor ? 0 : -1}
            class={`${d.slice(0, 7) !== month.slice(0, 7) ? 'out' : ''}${d === today ? ' today' : ''}`}
            aria-pressed={d === props.value}
            aria-label={`${weekday(d)} ${dayMonth(d)}`}
            disabled={props.max !== undefined && d > props.max}
            onClick={() => props.onPick(d)}
          >
            {dayNumber(d)}
          </button>
        ))}
      </div>
    </div>
  );
}

export function CalendarButton(props: {
  value: DiaryDate;
  onPick: (d: DiaryDate) => void;
  label: string;
  children: ComponentChildren;
  class?: string;
  max?: DiaryDate;
}) {
  const button = useRef<HTMLButtonElement>(null);
  const popId = useId();
  const pop = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        ref={button}
        type="button"
        class={props.class}
        aria-label={props.label}
        aria-haspopup="dialog"
        aria-expanded={open}
        popovertarget={popId}
      >
        {props.children}
      </button>
      <div
        id={popId}
        ref={pop}
        class="calendar"
        popover="auto"
        role="dialog"
        aria-label={props.label}
        onBeforeToggle={(e) => {
          if ((e as unknown as ToggleEvent).newState !== 'open') return;
          setOpen(true);
          place(button.current!, pop.current!);
        }}
        onToggle={(e) => setOpen((e as unknown as ToggleEvent).newState === 'open')}
      >
        {open && (
          <Calendar
            value={props.value}
            max={props.max}
            onPick={(d) => {
              pop.current!.hidePopover();
              button.current?.focus({ preventScroll: true });
              props.onPick(d);
            }}
          />
        )}
      </div>
    </>
  );
}

export function DateField(props: { label: string; value: DiaryDate; onChange: (d: DiaryDate) => void; max?: DiaryDate }) {
  const today = useToday();
  const near = props.value === today ? t.day.today : props.value === addDays(today, -1) ? t.day.yesterday : props.value === addDays(today, 1) ? t.day.tomorrow : null;
  const text = near ?? `${weekdayShort(props.value)} ${dateText(props.value, today)}`;
  return (
    <div class="field">
      <span class="label" aria-hidden="true">
        {props.label}
      </span>
      <CalendarButton value={props.value} onPick={props.onChange} max={props.max} label={`${props.label}: ${text}`} class="box date">
        <span>{text}</span>
        <Icon name="calendar" size={16} />
      </CalendarButton>
    </div>
  );
}

/** Jumps to the first field that can't be saved. Returns true when there is one. */
export function focusInvalid(root: HTMLElement | null): boolean {
  const el = root?.querySelector<HTMLElement>('[aria-invalid="true"], [data-ask] button');
  if (!el) return false;
  el.scrollIntoView({ block: inMobileUI() ? 'nearest' : 'center' });
  el.focus({ preventScroll: true });
  return true;
}

/** Focus once, after the element is on screen. */
export function useFocus<E extends HTMLElement>(select = false) {
  const ref = useRef<E>(null);
  useEffect(() => {
    ref.current?.focus({ preventScroll: true });
    if (select && ref.current instanceof HTMLInputElement) ref.current.select();
  }, []);
  return ref;
}

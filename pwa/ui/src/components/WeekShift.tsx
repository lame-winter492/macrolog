// More on some days, less on others. What one day gains the other six give up, so the week stays
// the same. Each day is a slider: pull it, use the arrow keys, or type the figure below.
import { useRef, useState } from 'preact/hooks';
import type { EnergyShare } from '../api';
import { mondayFirst, weekday, weekdayShort } from '../dates';
import { energy, energyText } from '../format';
import { t } from '../strings';
import { MiniCloth, useWidth } from './Cloth';
import { EnergyField } from './Fields';

const STEP = 10;
/** Hands `rest` to the other six days in steps of 10, and what is left over to the last of them. */
function balance(shift: number[], day: number, to: number): number[] {
  const next = [...shift];
  next[day] = to;
  const others = next.map((_, i) => i).filter((i) => i !== day);
  let rest = -next.reduce((a, b) => a + b, 0);
  while (Math.abs(rest) >= STEP) {
    // The day that is furthest from the rest takes the next step.
    const sign = Math.sign(rest);
    const i = others.reduce((a, b) => (sign * next[b] < sign * next[a] ? b : a));
    next[i] += sign * STEP;
    rest -= sign * STEP;
  }
  next[others[others.length - 1]] += rest;
  return next;
}

export function WeekShift(props: { base: number; share: EnergyShare; value: number[]; onChange: (v: number[]) => void; hidden: boolean }) {
  const { base, value, onChange } = props;
  const [ref, width] = useWidth<HTMLDivElement>();
  const [day, setDay] = useState(0);
  const names = mondayFirst(weekday);
  const short = mondayFirst(weekdayShort);
  const height = 120;
  const least = 800 - base;
  const most = base;
  // The scale stays put while a day is pulled.
  const domain = Math.max(base * 1.6, ...value.map((v) => base + v));
  const set = (i: number, shift: number) => onChange(balance(value, i, Math.round(Math.max(least, Math.min(most, shift)))));
  const pull = useRef<{ y: number; from: number; id: number } | null>(null);
  const cell = Math.floor((width - 6 * 8) / 7);
  return (
    <div class="week-shift" ref={ref}>
      <div class="shift-days">
        {value.map((v, i) => (
          <div
            key={i}
            role="slider"
            tabIndex={0}
            class={i === day ? 'shift-day on' : 'shift-day'}
            aria-label={t.plan.weekdayShift(names[i])}
            aria-valuemin={Math.round(least)}
            aria-valuemax={Math.round(most)}
            aria-valuenow={v}
            aria-valuetext={props.hidden ? undefined : energyText(base + v)}
            onFocus={() => setDay(i)}
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              setDay(i);
              e.currentTarget.setPointerCapture(e.pointerId);
              pull.current = { y: e.clientY, from: v, id: e.pointerId };
            }}
            onPointerMove={(e) => {
              const p = pull.current;
              if (!p || p.id !== e.pointerId) return;
              set(i, Math.round((p.from + ((p.y - e.clientY) / height) * domain) / STEP) * STEP);
            }}
            onPointerUp={() => (pull.current = null)}
            onPointerCancel={() => (pull.current = null)}
            onKeyDown={(e) => {
              const by = { ArrowUp: STEP, ArrowRight: STEP, ArrowDown: -STEP, ArrowLeft: -STEP, PageUp: 100, PageDown: -100 }[e.key];
              if (!by) return;
              e.preventDefault();
              set(i, v + by * (e.shiftKey ? 10 : 1));
            }}
          >
            {cell > 0 && (
              <span class="flip">
                <MiniCloth width={cell} height={height} bands={[{ id: 0, kcal: base + v, share: props.share, meal_id: 0 }]} target={null} domain={domain} />
              </span>
            )}
            <b>{short[i]}</b>
            {!props.hidden && <small>{energy(base + v)}</small>}
          </div>
        ))}
      </div>
      {!props.hidden && (
        <EnergyField class="short" label={names[day]} value={base + value[day]} onChange={(k) => k !== null && k >= 800 && set(day, k - base)} />
      )}
    </div>
  );
}

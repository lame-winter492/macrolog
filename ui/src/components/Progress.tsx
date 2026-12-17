import type { Macros } from '../api';
import { useAnimatedNumber } from '../anim';
import { grams, kcal } from '../util';
import { Chevron, Flame } from './icons';

/** Warm gradient bar with the remaining amount written in the empty part of the track. */
export function CaloriesTile(props: { totals: Macros; goals: Macros; onLog: () => void }) {
  const { totals: t, goals: g } = props;
  const eaten = useAnimatedNumber(t.kcal);
  const left = g.kcal - eaten;
  const frac = g.kcal > 0 ? Math.min(eaten / g.kcal, 1) : 0;
  const over = g.kcal > 0 && t.kcal > g.kcal * 1.02;
  const status =
    t.kcal === 0 ? 'Nothing logged yet' : over ? `${kcal(-left)} kcal over goal` : left < g.kcal * 0.05 ? 'Right on target' : `${Math.round(frac * 100)}% of daily goal`;

  return (
    <section class="tile hero">
      <header class="tile-head">
        <span class="badge cal">
          <Flame size={18} />
        </span>
        <div class="grow">
          <h2>Calories</h2>
          <p class="sub">{status}</p>
        </div>
        <button class="pill light" onClick={props.onLog}>
          Log meal <Chevron />
        </button>
      </header>
      <div class="hero-nums">
        <div>
          <span class="eyebrow">Eaten</span>
          <b class="num-xl">{kcal(eaten)}</b>
        </div>
        <div>
          <span class="eyebrow">Goal</span>
          <b class="num-l muted-num">{kcal(g.kcal)}</b>
        </div>
      </div>
      <div class={`gbar${over ? ' over' : ''}${frac > 0.5 ? ' label-out' : ''}`}>
        <div
          class="gbar-fill"
          style={{ width: `${Math.max(frac * 100, eaten > 1 ? 3 : 0)}%`, backgroundSize: frac > 0 ? `${100 / frac}% 100%` : undefined }}
        />
        <span class="gbar-label">
          {over ? 'Over by' : 'Remaining'} <b>{kcal(Math.abs(left))}</b> kcal
        </span>
      </div>
    </section>
  );
}

/** A row of ticks that light up as you get closer to the goal. */
export function Ticks(props: { value: number; goal: number; count?: number }) {
  const n = props.count ?? 22;
  const lit = props.goal > 0 ? Math.round(Math.min(props.value / props.goal, 1) * n) : 0;
  return (
    <div class="ticks" role="progressbar" aria-valuenow={Math.round(props.value)} aria-valuemax={Math.round(props.goal)}>
      {Array.from({ length: n }, (_, i) => (
        <i class={i < lit ? 'on' : ''} />
      ))}
    </div>
  );
}

export function MacroTile(props: { kind: 'protein' | 'carbs' | 'fat'; label: string; value: number; goal: number }) {
  const { value: target, goal: g } = props;
  const v = useAnimatedNumber(target);
  const left = g - target;
  const sub = g <= 0 ? 'No goal set' : target === 0 ? `Goal ${grams(g)} g` : left > 0.5 ? `${grams(left)} g to go` : left < -g * 0.05 ? `${grams(-left)} g over` : 'Goal reached';
  return (
    <section class={`tile macro-tile ${props.kind}`}>
      <header class="tile-head">
        <div class="grow">
          <h3>{props.label}</h3>
          <p class="sub">{sub}</p>
        </div>
        <span class={`badge ${props.kind}`}>{props.label[0]}</span>
      </header>
      <div class="big">
        <b>{grams(v)}</b>
        <span>g</span>
      </div>
      <Ticks value={v} goal={g} />
      <div class="scale">
        <span>0</span>
        <span>{grams(g)} g</span>
      </div>
    </section>
  );
}

/** Small ring for the week strip. */
export function MiniRing(props: { value: number; goal: number }) {
  const r = 15;
  const len = 2 * Math.PI * r;
  const value = useAnimatedNumber(props.value, 900);
  const frac = props.goal > 0 ? Math.min(value / props.goal, 1) : 0;
  const over = props.goal > 0 && value > props.goal * 1.02;
  return (
    <svg class="mini-ring" viewBox="0 0 40 40" aria-hidden="true">
      <circle cx="20" cy="20" r={r} class="mr-track" />
      {frac > 0.005 && <circle cx="20" cy="20" r={r} class={over ? 'mr-fill over' : 'mr-fill'} stroke-dasharray={`${len * frac} ${len}`} transform="rotate(-90 20 20)" />}
    </svg>
  );
}

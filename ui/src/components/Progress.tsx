import type { Macros } from '../api';
import { grams, kcal, MACROS } from '../util';

function Ring(props: { value: number; goal: number }) {
  const r = 52;
  const len = 2 * Math.PI * r;
  const frac = props.goal > 0 ? Math.min(props.value / props.goal, 1) : 0;
  const over = props.goal > 0 && props.value > props.goal;
  return (
    <svg class="ring" viewBox="0 0 128 128" aria-hidden="true">
      <circle cx="64" cy="64" r={r} class="ring-track" />
      <circle
        cx="64"
        cy="64"
        r={r}
        class={over ? 'ring-fill over' : 'ring-fill'}
        stroke-dasharray={`${len * frac} ${len}`}
        transform="rotate(-90 64 64)"
      />
    </svg>
  );
}

export function Bar(props: { value: number; goal: number; kind: string }) {
  const pct = props.goal > 0 ? Math.min((props.value / props.goal) * 100, 100) : 0;
  const over = props.goal > 0 && props.value > props.goal * 1.05;
  return (
    <div class="bar" role="progressbar" aria-valuenow={Math.round(props.value)} aria-valuemax={Math.round(props.goal)}>
      <div class={`bar-fill ${props.kind}${over ? ' over' : ''}`} style={{ width: `${pct}%` }} />
    </div>
  );
}

/** Calories as a ring, macros as bars, all against the daily goals. */
export function DailyProgress(props: { totals: Macros; goals: Macros }) {
  const { totals: t, goals: g } = props;
  const left = g.kcal - t.kcal;
  return (
    <section class="card progress">
      <div class="kcal-block">
        <Ring value={t.kcal} goal={g.kcal} />
        <div class="kcal-text">
          <b>{kcal(Math.abs(left))}</b>
          <span>{left >= 0 ? 'kcal left' : 'kcal over'}</span>
        </div>
      </div>
      <div class="kcal-sum">
        <div>
          <span class="label">Eaten</span>
          <b>{kcal(t.kcal)}</b>
        </div>
        <div>
          <span class="label">Goal</span>
          <b>{kcal(g.kcal)}</b>
        </div>
      </div>
      <div class="macro-bars">
        {MACROS.map((m) => (
          <div class="macro">
            <div class="macro-head">
              <span class={`dot ${m.key}`}>{m.label}</span>
              <span>
                <b>{grams(t[m.key])}</b> / {grams(g[m.key])} g
              </span>
            </div>
            <Bar value={t[m.key]} goal={g[m.key]} kind={m.key} />
          </div>
        ))}
      </div>
    </section>
  );
}

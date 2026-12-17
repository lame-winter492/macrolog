import type { Macros } from '../api';
import { useAnimatedNumber } from '../anim';
import { grams, kcal } from '../util';
import { Chevron, Flame, ListIcon, Target, Trend } from './icons';

/** Smooth line through daily values, with a soft fill underneath and a dot on the last value. */
export function Sparkline(props: { values: number[]; width?: number; height?: number; goal?: number }) {
  const W = props.width ?? 150;
  const H = props.height ?? 56;
  const vals = props.values;
  if (vals.length < 2) return null;
  const max = Math.max(...vals, props.goal ?? 0, 1) * 1.1;
  const pts = vals.map((v, i) => [(i / (vals.length - 1)) * (W - 8) + 4, H - 4 - (v / max) * (H - 10)] as const);
  // Catmull-Rom through the points, written as cubic Béziers.
  let d = `M${pts[0][0]},${pts[0][1]}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] ?? pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] ?? p2;
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += ` C${c1[0]},${c1[1]} ${c2[0]},${c2[1]} ${p2[0]},${p2[1]}`;
  }
  const last = pts[pts.length - 1];
  const gy = props.goal ? H - 4 - (props.goal / max) * (H - 10) : null;
  return (
    <svg class="spark" viewBox={`0 0 ${W} ${H}`} width={W} height={H} aria-hidden="true">
      <defs>
        <linearGradient id="sparkFill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stop-color="var(--cal-2)" stop-opacity="0.35" />
          <stop offset="1" stop-color="var(--cal-2)" stop-opacity="0" />
        </linearGradient>
      </defs>
      {gy != null && <line x1="0" x2={W} y1={gy} y2={gy} class="spark-goal" />}
      <path d={`${d} L${last[0]},${H} L${pts[0][0]},${H} Z`} fill="url(#sparkFill)" class="spark-area" />
      <path d={d} class="spark-line" pathLength={1} />
      <circle cx={last[0]} cy={last[1]} r="4" class="spark-dot" />
    </svg>
  );
}

/** The day's calories: striped bar with an end marker, trend sparkline and a stat strip. */
export function CaloriesTile(props: {
  totals: Macros;
  goals: Macros;
  items: number;
  streak: number;
  trend: number[];
  onLog: () => void;
}) {
  const { totals: t, goals: g } = props;
  const eaten = useAnimatedNumber(t.kcal);
  const left = g.kcal - t.kcal;
  const frac = g.kcal > 0 ? Math.min(eaten / g.kcal, 1) : 0;
  const over = g.kcal > 0 && t.kcal > g.kcal * 1.02;
  const pct = g.kcal > 0 ? Math.round((t.kcal / g.kcal) * 100) : 0;
  const logged = props.trend.filter((v) => v > 0);
  const avg = logged.length ? logged.reduce((a, b) => a + b, 0) / logged.length : 0;

  return (
    <section class={`tile hero${over ? ' is-over' : ''}`}>
      <header class="tile-head">
        <span class="badge cal">
          <Flame size={18} />
        </span>
        <div class="grow">
          <h2>Calories</h2>
          <p class="sub streak">
            {props.streak > 0 ? (
              <>
                <Flame size={13} /> {props.streak}-day streak
              </>
            ) : (
              'Log a meal to start a streak'
            )}
          </p>
        </div>
        <button class="pill light" onClick={props.onLog}>
          Log meal <Chevron />
        </button>
      </header>

      <div class="sbar">
        <div class="sbar-fill" style={{ width: `${frac * 100}%` }}>
          {frac > 0.01 && <i class="sbar-marker" />}
        </div>
      </div>

      <div class="hero-main">
        <div class="hero-big">
          <b class="num-xl">{kcal(eaten)}</b>
          <span class="unit">
            kcal eaten
            <span class={`pct${over ? ' over-text' : ''}`}>{pct}% of goal</span>
          </span>
        </div>
        {logged.length >= 2 && (
          <div class="hero-trend">
            <Sparkline values={logged} goal={g.kcal} />
            <span class="trend-label">
              <b>{kcal(avg)}</b> avg · last 7 days
            </span>
          </div>
        )}
      </div>

      <div class="strip">
        <div>
          <Target />
          <span>
            <b>{kcal(Math.abs(left))}</b>
            <small>{left >= 0 ? 'kcal left' : 'kcal over'}</small>
          </span>
        </div>
        <div>
          <Trend />
          <span>
            <b>{kcal(g.kcal)}</b>
            <small>kcal goal</small>
          </span>
        </div>
        <div>
          <ListIcon />
          <span>
            <b>{props.items}</b>
            <small>{props.items === 1 ? 'item logged' : 'items logged'}</small>
          </span>
        </div>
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
  const pct = g > 0 ? Math.round((target / g) * 100) : 0;
  const sub = g <= 0 ? 'No goal set' : target === 0 ? 'Nothing yet' : left > 0.5 ? `${grams(left)} g to go` : left < -g * 0.05 ? `${grams(-left)} g over` : 'Goal reached';
  return (
    <section class={`tile macro-tile ${props.kind}`}>
      <header class="tile-head">
        <div class="grow">
          <h3>{props.label}</h3>
          <p class="sub">{sub}</p>
        </div>
        <span class="pct-badge">{pct}%</span>
      </header>
      <div class="big">
        <b>{grams(v)}</b>
        <span>/ {grams(g)} g</span>
      </div>
      <Ticks value={v} goal={g} count={18} />
    </section>
  );
}

/** Small ring for the week strip and the island. */
export function MiniRing(props: { value: number; goal: number; size?: number }) {
  const value = useAnimatedNumber(props.value, 900);
  const r = 15;
  const len = 2 * Math.PI * r;
  const frac = props.goal > 0 ? Math.min(value / props.goal, 1) : 0;
  const over = props.goal > 0 && value > props.goal * 1.02;
  return (
    <svg class="mini-ring" viewBox="0 0 40 40" width={props.size} height={props.size} aria-hidden="true">
      <circle cx="20" cy="20" r={r} class="mr-track" />
      {frac > 0.005 && <circle cx="20" cy="20" r={r} class={over ? 'mr-fill over' : 'mr-fill'} stroke-dasharray={`${len * frac} ${len}`} transform="rotate(-90 20 20)" />}
    </svg>
  );
}

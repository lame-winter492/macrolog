import { useEffect, useState } from 'preact/hooks';
import { api, type DayTotal, type Macros } from '../api';
import { Num, useAnimatedNumber } from '../anim';
import { Sparkline, Ticks } from '../components/Progress';
import { addDays, errorText, grams, kcal, MACROS, parseDate, prettyDate, today } from '../util';

const RANGES = [7, 30, 90];

export function History(props: { openDay: (d: string) => void }) {
  const [days, setDays] = useState(30);
  const [rows, setRows] = useState<DayTotal[] | null>(null);
  const [goals, setGoals] = useState<Macros | null>(null);
  const [error, setError] = useState('');
  const to = today();
  const from = addDays(to, -(days - 1));

  useEffect(() => {
    Promise.all([api.history(from, to), api.getGoals()]).then(
      ([h, g]) => {
        setRows(h);
        setGoals(g);
      },
      (e) => setError(errorText(e)),
    );
  }, [from, to]);

  const byDate = new Map((rows ?? []).map((r) => [r.date, r]));
  const all = Array.from({ length: days }, (_, i) => addDays(from, i));
  const logged = rows ?? [];
  const avg = (k: keyof Macros) => (logged.length ? logged.reduce((s, r) => s + r[k], 0) / logged.length : 0);
  const onTarget = goals ? logged.filter((r) => Math.abs(r.kcal - goals.kcal) <= goals.kcal * 0.1).length : 0;

  return (
    <div class="history">
      <div class="page-head">
        <div>
          <p class="eyebrow">Last {days} days</p>
          <h1>History</h1>
        </div>
        <div class="segmented compact">
          {RANGES.map((n) => (
            <button class={n === days ? 'on' : ''} onClick={() => setDays(n)}>
              {n}d
            </button>
          ))}
        </div>
      </div>
      {error && <p class="error">{error}</p>}
      {rows && goals && (
        <>
          <div class="stat-row">
            <section class="tile stat stat-avg">
              <h3>Average</h3>
              <p class="sub">per logged day</p>
              <div class="big">
                <b>
                  <Num value={avg('kcal')} format={kcal} />
                </b>
                <span>kcal</span>
              </div>
              {logged.length >= 2 ? (
                <Sparkline values={logged.map((r) => r.kcal)} goal={goals.kcal} width={260} height={64} />
              ) : (
                <AnimatedTicks value={avg('kcal')} goal={goals.kcal} />
              )}
              <div class="scale">
                <span>{logged.length >= 2 ? 'each logged day' : '0'}</span>
                <span>goal {kcal(goals.kcal)}</span>
              </div>
            </section>
            <section class="tile stat stat-logged">
              <h3>Logged</h3>
              <p class="sub">{onTarget} {onTarget === 1 ? 'day' : 'days'} within 10% of goal</p>
              <div class="big">
                <b>
                  <Num value={logged.length} format={(n) => String(Math.round(n))} />
                </b>
                <span>of {days} days</span>
              </div>
              <div class={`segments${days > 30 ? ' dense' : ''}`} key={days}>
                {all.map((d, i) => (
                  <i class={byDate.has(d) ? 'on' : ''} title={prettyDate(d)} style={{ '--i': i }} />
                ))}
              </div>
            </section>
            <section class="tile stat stat-macros">
              <h3>Macros</h3>
              <p class="sub">daily average</p>
              <ul class="macro-avgs">
                {MACROS.map((m) => (
                  <li>
                    <span class={`dot ${m.key}`}>{m.label}</span>
                    <b>
                      <Num value={avg(m.key)} format={grams} /> <small>/ {grams(goals[m.key])} g</small>
                    </b>
                    <span class={`mbar ${m.key}`}>
                      <i style={{ width: `${Math.min(avg(m.key) / Math.max(goals[m.key], 1), 1) * 100}%` }} />
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          </div>

          <section class="tile chart-tile">
            <header class="tile-head">
              <div class="grow">
                <h3>Calories per day</h3>
                <p class="sub">Dashed line is your goal. Click a day to open it.</p>
              </div>
            </header>
            <Chart key={days} dates={all} byDate={byDate} goal={goals.kcal} openDay={props.openDay} />
          </section>

          {logged.length > 0 ? (
            <section class="tile list-tile">
              <table class="table">
                <thead>
                  <tr>
                    <th>Day</th>
                    <th class="num">kcal</th>
                    <th class="num">Protein</th>
                    <th class="num">Carbs</th>
                    <th class="num">Fat</th>
                  </tr>
                </thead>
                <tbody>
                  {[...logged].reverse().map((r) => (
                    <tr class="clickable" onClick={() => props.openDay(r.date)}>
                      <td>{prettyDate(r.date)}</td>
                      <td class={`num strong ${goals.kcal && r.kcal > goals.kcal * 1.05 ? 'over-text' : ''}`}>{kcal(r.kcal)}</td>
                      <td class="num">{grams(r.protein)} g</td>
                      <td class="num">{grams(r.carbs)} g</td>
                      <td class="num">{grams(r.fat)} g</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          ) : (
            <section class="tile empty">
              <p>Nothing logged in the last {days} days.</p>
            </section>
          )}
        </>
      )}
    </div>
  );
}

function Chart(props: { dates: string[]; byDate: Map<string, DayTotal>; goal: number; openDay: (d: string) => void }) {
  const { dates, byDate, goal } = props;
  const W = 760, H = 220, padL = 44, padR = 20, padB = 24, padT = 12;
  const max = Math.max(goal * 1.25, ...dates.map((d) => byDate.get(d)?.kcal ?? 0), 100);
  const step = (W - padL - padR) / dates.length;
  const bw = Math.max(Math.min(step * 0.62, 18), 2);
  const y = (v: number) => padT + (H - padT - padB) * (1 - v / max);
  const labelEvery = dates.length <= 7 ? 1 : dates.length <= 30 ? 5 : 15;
  const ticks = [0, goal / 2, goal].filter((v, i, a) => a.indexOf(v) === i);

  return (
    <svg class="chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Calories per day">
      <defs>
        <linearGradient id="calGrad" x1="0" y1="1" x2="0" y2="0">
          <stop offset="0" stop-color="var(--cal-1)" />
          <stop offset="0.6" stop-color="var(--cal-2)" />
          <stop offset="1" stop-color="var(--cal-3)" />
        </linearGradient>
      </defs>
      {ticks.map((t) => (
        <g>
          <line x1={padL} x2={W - padR} y1={y(t)} y2={y(t)} class={t === goal ? 'goal-line' : 'grid-line'} />
          <text x={padL - 8} y={y(t) + 4} class="axis" text-anchor="end">
            {kcal(t)}
          </text>
        </g>
      ))}
      {dates.map((d, i) => {
        const v = byDate.get(d)?.kcal ?? 0;
        const x = padL + i * step + (step - bw) / 2;
        const over = goal > 0 && v > goal * 1.05;
        return (
          <g class="chart-day" onClick={() => props.openDay(d)}>
            <rect x={padL + i * step} y={padT} width={step} height={H - padT - padB} rx="6" class="hit" />
            {v > 0 ? (
              <rect
                x={x}
                y={y(v)}
                width={bw}
                height={y(0) - y(v)}
                rx={Math.min(5, bw / 2)}
                class={over ? 'col over' : 'col'}
                style={{ '--i': i }}
              />
            ) : (
              <rect x={x} y={y(0) - 3} width={bw} height={3} rx={1.5} class="col-empty" />
            )}
            <title>{`${prettyDate(d)}: ${v ? `${kcal(v)} kcal` : 'nothing logged'}`}</title>
            {(dates.length - 1 - i) % labelEvery === 0 && (
              <text x={padL + i * step + step / 2} y={H - 6} class="axis" text-anchor="middle">
                {dates.length <= 7
                  ? parseDate(d).toLocaleDateString(undefined, { weekday: 'short' })
                  : parseDate(d).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
}

function AnimatedTicks(props: { value: number; goal: number }) {
  return <Ticks value={useAnimatedNumber(props.value)} goal={props.goal} />;
}

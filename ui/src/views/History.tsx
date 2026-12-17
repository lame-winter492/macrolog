import { useEffect, useState } from 'preact/hooks';
import { api, type DayTotal, type Macros } from '../api';
import { addDays, errorText, grams, kcal, parseDate, prettyDate, today } from '../util';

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

  return (
    <div class="history">
      <div class="page-head">
        <h1>History</h1>
        <div class="segmented compact">
          {RANGES.map((n) => (
            <button class={n === days ? 'on' : ''} onClick={() => setDays(n)}>
              {n} days
            </button>
          ))}
        </div>
      </div>
      {error && <p class="error">{error}</p>}
      {rows && goals && (
        <>
          <section class="card stats">
            <div>
              <span class="label">Days logged</span>
              <b>
                {logged.length} <small>of {days}</small>
              </b>
            </div>
            <div>
              <span class="label">Average kcal</span>
              <b>
                {kcal(avg('kcal'))} <small>goal {kcal(goals.kcal)}</small>
              </b>
            </div>
            <div>
              <span class="label protein-text">Avg protein</span>
              <b>{grams(avg('protein'))} g</b>
            </div>
            <div>
              <span class="label carbs-text">Avg carbs</span>
              <b>{grams(avg('carbs'))} g</b>
            </div>
            <div>
              <span class="label fat-text">Avg fat</span>
              <b>{grams(avg('fat'))} g</b>
            </div>
          </section>
          <section class="card">
            <Chart dates={all} byDate={byDate} goal={goals.kcal} openDay={props.openDay} />
          </section>
          {logged.length > 0 ? (
            <div class="card table-card">
              <table class="table">
                <thead>
                  <tr>
                    <th>Day</th>
                    <th class="num">kcal</th>
                    <th class="num protein-text">Protein</th>
                    <th class="num carbs-text">Carbs</th>
                    <th class="num fat-text">Fat</th>
                  </tr>
                </thead>
                <tbody>
                  {[...logged].reverse().map((r) => (
                    <tr class="clickable" onClick={() => props.openDay(r.date)}>
                      <td>{prettyDate(r.date)}</td>
                      <td class={`num ${goals.kcal && r.kcal > goals.kcal * 1.05 ? 'over-text' : ''}`}>{kcal(r.kcal)}</td>
                      <td class="num">{grams(r.protein)} g</td>
                      <td class="num">{grams(r.carbs)} g</td>
                      <td class="num">{grams(r.fat)} g</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div class="card empty">
              <p>Nothing logged in the last {days} days.</p>
            </div>
          )}
        </>
      )}
    </div>
  );
}

function Chart(props: { dates: string[]; byDate: Map<string, DayTotal>; goal: number; openDay: (d: string) => void }) {
  const { dates, byDate, goal } = props;
  const W = 760, H = 200, padL = 40, padB = 22, padT = 10;
  const max = Math.max(goal * 1.25, ...dates.map((d) => byDate.get(d)?.kcal ?? 0), 100);
  const step = (W - padL) / dates.length;
  const bw = Math.max(Math.min(step * 0.7, 22), 2);
  const y = (v: number) => padT + (H - padT - padB) * (1 - v / max);
  const labelEvery = dates.length <= 7 ? 1 : dates.length <= 30 ? 5 : 15;
  const ticks = [0, goal / 2, goal].filter((v, i, a) => a.indexOf(v) === i);

  return (
    <svg class="chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Calories per day">
      {ticks.map((t) => (
        <g>
          <line x1={padL} x2={W} y1={y(t)} y2={y(t)} class={t === goal ? 'goal-line' : 'grid-line'} />
          <text x={padL - 6} y={y(t) + 4} class="axis" text-anchor="end">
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
            <rect x={padL + i * step} y={padT} width={step} height={H - padT - padB} class="hit" />
            {v > 0 && <rect x={x} y={y(v)} width={bw} height={y(0) - y(v)} rx={Math.min(3, bw / 2)} class={over ? 'col over' : 'col'} />}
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

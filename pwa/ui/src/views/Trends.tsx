// Looking back: calories, body weight and nutrition over time.
import { useState } from 'preact/hooks';
import { api, type DayRow, type NutrientRow, type PeriodSummary } from '../api';
import { Select } from '../components/Fields';
import { energyFig, nutrientHidden, nutrientText, useHidden } from '../components/figures';
import { Icon } from '../components/Icon';
import { usePhone } from '../components/Sheet';
import { ErrorState, Loading } from '../components/States';
import { Tabs } from '../components/Tabs';
import { useQuery, useSettings, useToday } from '../data';
import {
  addDays, addMonths, dateText, dayMonth, dayMonthShort, dayNumber, daysBetween, firstOfMonth, lastOfMonth, monthYear, startOfWeek, weekday, weekdayShort,
} from '../dates';
import { energy, energyText, energyUnit, num } from '../format';
import { t } from '../strings';
import { MICRO, PART_OF } from './Foods';
import { dayLabel, dayPath, leftOut, sharedDomain } from './Today';
import { WeightPart } from './WeightPart';

type Range = 'month' | 'quarter' | 'year';
const DAYS: Record<Range, number> = { month: 28, quarter: 91, year: 364 };
let lastRange: Range = 'month';

export default function Trends(props: { route: string }) {
  const part = props.route.split('/')[2];
  const tab = part === 'weight' || part === 'nutrients' ? part : 'intake';
  const [range, setRangeState] = useState<Range>(lastRange);
  const today = useToday();
  const from = addDays(today, 1 - DAYS[range]);
  const s = t.trends;
  return (
    <div class="page trends">
      <header class="page-head">
        <h1 class="t-title">{s.title}</h1>
        <Select
          label={s.range}
          quietLabel
          value={range}
          options={(['month', 'quarter', 'year'] as const).map((v) => ({ value: v, label: v === 'month' && tab === 'intake' ? s.month : s.ranges[v] }))}
          onChange={(r) => setRangeState((lastRange = r))}
        />
      </header>
      <Tabs label={s.title} value={tab} items={(['intake', 'weight', 'nutrients'] as const).map((v) => ({ value: v, label: s.tabs[v], href: `#/trends/${v}` }))} />
      {tab === 'weight' ? (
        <WeightPart from={from} />
      ) : tab === 'nutrients' ? (
        <NutrientPart from={from} />
      ) : range === 'month' ? (
        <Month />
      ) : (
        <Weeks from={from} title={s.ranges[range]} yearly={range === 'year'} />
      )}
    </div>
  );
}

// ---- intake ----

function IntakeSummary(props: { of: PeriodSummary | undefined }) {
  const x = props.of;
  const s = t.trends;
  const hidden = useHidden();
  return (
    <section class="intake-summary" aria-label={s.average}>
      {!hidden.calories && <div class="intake-average">
        <span class="ink-2">{s.average}</span>
        <strong class="t-day">{x?.avg ? <>{energy(x.avg.kcal)} <small>{energyUnit()}</small></> : t.common.none}</strong>
      </div>}
      <dl class="intake-stats">
        {!hidden.calories && <div><dt>{s.target}</dt><dd>{x?.avg_target_kcal != null ? energyText(x.avg_target_kcal) : t.common.none}</dd></div>}
        <div><dt>{s.logged}</dt><dd>{x ? s.ofDays(x.logged_days, x.days) : t.common.none}</dd></div>
        <div><dt>{s.counted}</dt><dd>{x?.counted_days ?? t.common.none}</dd></div>
      </dl>
      {x && x.counted_days === 0 && <p class="t-small ink-3">{x.logged_days ? s.sentence({ days: 0, avg: null, target: null }) : s.empty}</p>}
    </section>
  );
}

const Legend = ({ partial = true }: { partial?: boolean }) => (
  <ul class="legend-row" aria-label={t.trends.legend}>
    <li><i class="intake-key target-key" aria-hidden="true" />{t.trends.target}</li>
    <li><i class="intake-key over-key" aria-hidden="true" />{t.trends.overTarget}</li>
    {partial && <li><i class="intake-key partial-key" aria-hidden="true" />{t.trends.incomplete}</li>}
  </ul>
);

/** At phone size a full-width target rule looks like a second bar. Put the
 * reference beside the track, only when there is a completed intake to compare. */
function MonthBar({ row, domain, future }: { row?: DayRow; domain: number; future: boolean }) {
  const kcal = row?.kcal;
  const goal = row?.target_kcal;
  const partial = row != null && leftOut(row);
  const height = (value: number) => `${100 * Math.max(0, Math.min(1, value / domain))}%`;
  const hasIntake = kcal != null && !future;
  const hasGoal = goal != null && goal > 0;
  return <span class={`month-meter${future ? ' future' : ''}${partial ? ' partial' : ''}`} aria-hidden="true">
    <span class="month-track">
      {hasIntake && (kcal > 0
        ? <span class="month-fill" style={{ height: height(kcal) }}>
            {hasGoal && kcal > goal && <span class="month-over" style={{ height: `${(kcal - goal) / kcal * 100}%` }} />}
          </span>
        : kcal === 0 && energyFig(0) && <span class="month-zero">0</span>)}
    </span>
    {hasIntake && kcal > 0 && hasGoal && row?.counted && <i class="month-target" style={{ bottom: height(goal) }} />}
  </span>;
}

// The larger week/year plots retain their original target rules.
function IntakeBar({ kcal, target, domain }: {
  kcal?: number | null; target?: number | null; domain: number;
}) {
  const ratio = (value: number) => Math.min(1, Math.max(0, value / domain));
  const total = kcal == null ? 0 : ratio(kcal);
  const goal = target == null || target <= 0 ? null : ratio(target);
  const inside = goal === null ? total : Math.min(total, goal);
  return (
    <span class="intake-bar" aria-hidden="true">
      <i class="intake-fill" style={{ height: `${inside * 100}%` }} />
      {goal !== null && total > goal && <i class="intake-excess" style={{
        bottom: `${goal * 100}%`, height: `${(total - goal) * 100}%`,
      }} />}
      {goal !== null && <i class="intake-goal" style={{ bottom: `${Math.min(99, goal * 100)}%` }} />}
    </span>
  );
}

function WeeklyDetails({ weeks, today }: { weeks: PeriodSummary[]; today: string }) {
  return <details class="trend-details">
    <summary><span>{t.trends.weeklyDetails}</span><Icon name="chevron.down" size={16} /></summary>
    <WeekTable weeks={weeks} today={today} />
  </details>;
}

function Month() {
  const today = useToday();
  const start = useSettings().week_start;
  const [month, setMonth] = useState(firstOfMonth(today));
  const last = lastOfMonth(month);
  const from = startOfWeek(month, start);
  const to = addDays(startOfWeek(last, start), 6);
  const until = last < today ? last : today;
  const rows = useQuery(`history:${from}:${to}`, () => api.history(from, to));
  const sumQuery = useQuery(`summary:${month}:${until}`, () => api.summary(month, until));
  const weeksQuery = useQuery(`weeks:${month}:${last}`, () => api.weeks(month, last));
  const sum = sumQuery.key === `summary:${month}:${until}` ? sumQuery.data : undefined;
  const weeks = weeksQuery.key === `weeks:${month}:${last}` ? weeksQuery.data : undefined;
  const s = t.trends;
  if (rows.error) return <ErrorState error={rows.error} retry={rows.retry} />;
  const list = rows.data?.[0]?.date === from ? rows.data : undefined;
  const domain = list ? sharedDomain(list) : 1;
  const dates = Array.from({ length: daysBetween(from, to) + 1 }, (_, i) => addDays(from, i));
  const now = firstOfMonth(today) === month;
  return (
    <>
      <div class="month-head">
        <h2 class="t-large">{monthYear(month)}</h2>
        <div class="steps">
          <button type="button" class="ib" aria-label={s.previousMonth} onClick={() => setMonth(addMonths(month, -1))}>
            <Icon name="chevron.left" size={16} />
          </button>
          <button type="button" class="ib" aria-label={s.nextMonth} disabled={now} onClick={() => setMonth(addMonths(month, 1))}>
            <Icon name="chevron.right" size={16} />
          </button>
        </div>
      </div>
      <IntakeSummary of={sum} />
      {rows.slow && !list && <Loading slow />}
      <div class="month-grid">
        <div class="calendar-cloth" aria-label={s.calendar}>
          {dates.slice(0, 7).map((d) => (
            <span key={d} class="t-tiny ink-3 wd" aria-hidden="true">
              {weekdayShort(d)}
            </span>
          ))}
          {dates.map((d, i) => {
            const r = list?.[i];
            const future = d > today;
            return (
              <a
                key={d}
                href={`#${dayPath(d, today)}`}
                class={`day-cell${d < month || d > last ? ' out' : ''}${d === today ? ' today' : ''}`}
                aria-label={r ? dayLabel(r, today) : `${weekday(d)} ${dateText(d, today)}`}
                aria-current={d === today ? 'date' : undefined}
              >
                <span class="t-tiny">{dayNumber(d)}</span>
                <MonthBar row={r} domain={domain} future={future} />
                {r && !future && <DayTip r={r} />}
              </a>
            );
          })}
        </div>
      </div>
      <Legend />
      {weeks && <WeeklyDetails weeks={weeks} today={today} />}
    </>
  );
}

function DayTip(props: { r: DayRow }) {
  const { r } = props;
  const lines = r.kcal === null ? [t.trends.noEntries] : [energyFig(r.kcal), energyFig(r.target_kcal) && `${t.trends.target} ${energyFig(r.target_kcal)}`, leftOut(r) && t.trends.leftOut];
  return (
    <span class="tip cell-tip" aria-hidden="true">
      <b>
        {weekdayShort(r.date)} {dayMonth(r.date)}
      </b>
      {lines.filter(Boolean).map((l) => (
        <span key={l}>{l}</span>
      ))}
    </span>
  );
}

function WeekTable(props: { weeks: PeriodSummary[]; today: string }) {
  const s = t.trends;
  const hidden = useHidden();
  const list = [...props.weeks].reverse();
  return (
    <table class="ruled week-table">
      <thead>
        <tr>
          <th scope="col">{s.week}</th>
          {!hidden.calories && (
            <>
              <th scope="col" class="num">
                {s.average}
              </th>
              <th scope="col" class="num">
                {s.target}
              </th>
            </>
          )}
          <th scope="col" class="num">
            {s.logged}
          </th>
        </tr>
      </thead>
      <tbody>
        {list.map((w) => {
          const passed = Math.max(0, Math.min(7, daysBetween(w.from, props.today) + 1));
          return (
            <tr key={w.from} class={passed === 0 ? 'ink-3' : undefined}>
              <th scope="row">
                <span class="sr">{s.weekOf(dayMonth(w.from))}</span>
                <span aria-hidden="true">{dayMonthShort(w.from)}</span>
              </th>
              {!hidden.calories && (
                <>
                  <td class="num">{w.avg ? energyText(w.avg.kcal) : t.common.none}</td>
                  <td class="num ink-2">{w.avg_target_kcal !== null ? energyText(w.avg_target_kcal) : t.common.none}</td>
                </>
              )}
              <td class="num ink-2">{passed ? s.ofDays(w.logged_days, passed) : t.common.none}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function Weeks(props: { from: string; title: string; yearly: boolean }) {
  const today = useToday();
  const { from } = props;
  const q = useQuery(`weeks:${from}:${today}`, () => api.weeks(from, today));
  const sumQuery = useQuery(`summary:${from}:${today}`, () => api.summary(from, today));
  const sum = sumQuery.key === `summary:${from}:${today}` ? sumQuery.data : undefined;
  const monthKey = props.yearly ? `monthly-summary:${from}:${today}` : null;
  const monthly = useQuery(monthKey, () => {
    const requests: Promise<PeriodSummary>[] = [];
    for (let start = from; start <= today;) {
      const endOfMonth = lastOfMonth(firstOfMonth(start));
      const end = endOfMonth < today ? endOfMonth : today;
      requests.push(api.summary(start, end));
      start = addDays(end, 1);
    }
    return Promise.all(requests);
  });
  const phone = usePhone();
  if (q.error) return <ErrorState error={q.error} retry={q.retry} />;
  const list = q.key === `weeks:${from}:${today}` ? q.data ?? [] : [];
  const chart = props.yearly ? (monthly.key === monthKey ? monthly.data ?? [] : []) : list;
  const domain = Math.max(1, ...chart.map((w) => Math.max(w.avg?.kcal ?? 0, w.avg_target_kcal ?? 0)));
  const every = Math.max(1, Math.ceil(chart.length / (phone ? 4 : 8)));
  return (
    <>
      <div class="month-head">
        <h2 class="t-large">{props.title}</h2>
      </div>
      <IntakeSummary of={sum} />
      {props.yearly && monthly.error ? <ErrorState error={monthly.error} retry={monthly.retry} /> : null}
      {!chart.length && !monthly.error && <Loading slow={q.slow || monthly.slow} />}
      <div class="week-run" style={{ gap: '6px' }} aria-hidden="true">
        {chart.map((w, i) => (
            <div key={w.from}>
              <IntakeBar kcal={w.avg?.kcal} target={w.avg_target_kcal} domain={domain} />
              <span class={i < chart.length / 2 ? 'tip cell-tip' : 'tip cell-tip end'}>
                <b>{props.yearly ? monthYear(w.from) : t.trends.weekOf(dayMonth(w.from))}</b>
                {w.avg ? energyFig(w.avg.kcal) : t.trends.noEntries}
              </span>
              {i === chart.length - 1
                ? <small class="last-tick">{dayMonthShort(w.from)}</small>
                : i % every === 0 && i < chart.length - every * 0.7 && <small>{dayMonthShort(w.from)}</small>}
            </div>
          ))}
      </div>
      <Legend partial={false} />
      {list.length > 0 && <WeeklyDetails weeks={list} today={today} />}
    </>
  );
}

// ---- nutrients ----

const FIRST = ['kcal', 'protein_g', 'carbs_g', 'sugars_g', 'added_sugars_g', 'fat_g', 'saturated_g', 'fibre_g', 'salt_g', 'alcohol_g'];
const CORE_NUTRIENTS = ['kcal', 'protein_g', 'carbs_g', 'fat_g'];
const RARE = ['alcohol_g', 'added_sugars_g'];
function NutrientPart(props: { from: string }) {
  const today = useToday();
  const hidden = useHidden();
  const q = useQuery(`nutrients:${props.from}:${today}`, () => api.nutrients(props.from, today));
  const n = t.nutrients;
  if (q.error) return <ErrorState error={q.error} retry={q.retry} />;
  if (!q.data) return <Loading slow={q.slow} />;
  if (!q.data.some((r) => r.of > 0)) return <p class="quiet-state">{n.empty}</p>;
  const rows = (keys: string[]) => keys.flatMap((k) => q.data!.filter((r) => r.key === k));
  const main = rows(CORE_NUTRIENTS).filter((r) => !nutrientHidden(r.key, hidden));
  const more = rows(FIRST.filter((key) => !CORE_NUTRIENTS.includes(key)))
    .filter((r) => !nutrientHidden(r.key, hidden) && !(r.avg_per_day === null && RARE.includes(r.key)));
  const micro = rows(MICRO).filter((r) => r.avg_per_day !== null);
  return (
    <>
      <p class="say">{n.intro}</p>
      {main.length > 0 && <NutrientTable rows={main} />}
      <details class="trend-details">
        <summary><span>{t.trends.nutritionDetails}</span><Icon name="chevron.down" size={16} /></summary>
        {more.length > 0 && <NutrientTable rows={more} />}
        <h2 class="t-head nutrient-more-title">{n.vitamins}</h2>
        {micro.length > 0 ? <NutrientTable rows={micro} /> : <p class="ink-3">{n.noVitamins}</p>}
      </details>
    </>
  );
}
function NutrientTable({ rows }: { rows: NutrientRow[] }) {
  const n = t.nutrients;
  return (
      <table class="ruled nutrient-table">
        <thead>
          <tr>
            <th scope="col">{n.nutrient}</th>
            <th scope="col" class="num">
              {n.average}
            </th>
            <th scope="col">{n.reference}</th>
            <th scope="col">{n.known}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <Line key={r.key} r={r} />
          ))}
        </tbody>
      </table>
  );
}
function Line(props: { r: NutrientRow }) {
  const { r } = props;
  const n = t.nutrients;
  const short = r.avg_per_day !== null && r.of > 0 && r.known / r.of < 0.8;
  const ref = r.reference;
  return (
    <tr class={PART_OF.has(r.key) ? 'sub' : undefined}>
      <th scope="row">{t.nutrient[r.key]}</th>
      <td class="num">{r.avg_per_day === null ? <span class="ink-3">{n.nobody}</span> : nutrientText(r.key, r.avg_per_day)}</td>
      <td class="ink-2 ref">{ref && (ref.kind === 'at_least' ? n.atLeast : n.atMost)(nutrientText(r.key, ref.amount), ref.source)}</td>
      <td class="ink-3 known">
        {r.avg_per_day !== null && n.knownOf(num(r.known), num(r.of))}
        {short && (
          <span class="short-of">
            <i class="chip unknown" aria-hidden="true" />
            {n.incomplete}
          </span>
        )}
      </td>
    </tr>
  );
}

// Trends, Weight: the trend, the weigh-ins behind it, measurements and what check-ins measured.
import { useState } from 'preact/hooks';
import { act, done } from '../actions';
import { api, type MeasurementKind, type WeightPoint } from '../api';
import { DateField, NumberField, Select, WeightField } from '../components/Fields';
import { useHidden, weightFig } from '../components/figures';
import { Icon } from '../components/Icon';
import { usePhone } from '../components/Sheet';
import { ErrorState, Loading } from '../components/States';
import { toast } from '../components/Toast';
import { WeightChart } from '../components/WeightChart';
import { useQuery, useSettings, useToday } from '../data';
import { dateText, dayMonth, dayMonthShort } from '../dates';
import { energyText, fromLength, lengthText, lengthUnit, num, toWeight, unitPrefs, weightDelta, weightText, weightUnit } from '../format';
import { t } from '../strings';
import { useSaveWeight } from './DayExtras';

export function WeightPart(props: { from: string }) {
  const s = useSettings();
  const w = t.weight;
  if (s.consent_at) return <Open from={props.from} />;
  return (
    <div class="quiet-state">
      <h2 class="t-head">{w.closedTitle}</h2>
      <p>{w.closed}</p>
      <div class="actions">
        <a class="btn primary" href="#/consent">
          {w.agree}
        </a>
      </div>
    </div>
  );
}

function Open(props: { from: string }) {
  const today = useToday();
  const phone = usePhone();
  const hidden = useHidden();
  const { from } = props;
  const q = useQuery(`weights:${from}:${today}`, () => api.weights(from, today));
  const w = t.weight;
  if (q.error) return <ErrorState error={q.error} retry={q.retry} />;
  const r = q.data;
  if (!r) return <Loading slow={q.slow} />;
  const rate = r.rate_kg_per_week;
  const dir = rate === null || Math.abs(rate) < 0.05 ? null : rate > 0 ? 'up' : 'down';
  return (
    <>
      <section class="weight-top">
        {!r.latest || hidden.weight ? (
          <p class="t-large">{hidden.weight ? (rate === null ? w.noneHidden : w.hidden[dir ?? 'steady']) : w.noneEver}</p>
        ) : (
          <>
            <Big kg={r.latest.trend_kg} />
            <p class="ink-2">{rate === null ? w.trend : dir ? w.trendRate(weightDelta(rate), dir) : w.trendSteady}</p>
            {r.goal_range && r.goal_weight_kg !== null && (
              <p class="ink-3">{w.goalRange(weightText(r.goal_weight_kg), dateText(r.goal_range.earliest, today), dateText(r.goal_range.latest, today))}</p>
            )}
          </>
        )}
      </section>
      {r.points.length > 0 ? (
        <>
          <WeightChart points={r.points} from={from} to={today} goal={r.goal_weight_kg} height={phone ? 220 : 320} hidden={hidden.weight} today={today} />
          {!hidden.weight && <p class="hint chart-hint">{r.points.length < 2 ? w.one : w.axis}</p>}
        </>
      ) : (
        r.latest && <p class="quiet-state">{w.none}</p>
      )}
      <div class="weight-grid">
        <section class="section">
          <h2 class="t-head">{w.weighIn}</h2>
          <WeighForm />
          {r.points.length > 0 && !hidden.weight && <WeighList points={r.points} today={today} />}
        </section>
        <div>
          <Measures from={from} to={today} />
          <Burned />
        </div>
      </div>
    </>
  );
}

const Big = (props: { kg: number }) =>
  unitPrefs().weight_unit === 'st' ? (
    <p class="t-title">{weightText(props.kg)}</p>
  ) : (
    <p class="plan-figure">
      <span class="t-day">{num(toWeight(props.kg), 1, 1)}</span>
      <span class="t-large ink-2">{weightUnit()}</span>
    </p>
  );

function WeighForm() {
  const today = useToday();
  const [date, setDate] = useState(today);
  const [kg, setKg] = useState<number | null>(null);
  const [tried, setTried] = useState(false);
  const { save, dialog } = useSaveWeight(date, () => {
    setKg(null);
    setTried(false);
    toast(t.common.saved);
  });
  return (
    <form
      class="line-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (kg === null || kg < 25 || kg > 400) return setTried(true);
        void save(kg);
      }}
    >
      <DateField label={t.weight.date} value={date} onChange={setDate} max={today} />
      <WeightField label={t.profile.weight} value={kg} onChange={setKg} min={25} max={400} error={tried && kg === null && t.error.field.required} />
      <button type="submit" class="btn">
        {t.common.save}
      </button>
      {dialog}
    </form>
  );
}

function WeighList(props: { points: WeightPoint[]; today: string }) {
  const w = t.weight;
  const [all, setAll] = useState(false);
  const list = [...props.points].reverse();
  const shown = all ? list : list.slice(0, 7);
  const remove = async (p: WeightPoint) => {
    if (await done(() => api.deleteWeight(p.id)))
      toast(w.deleted, () => act(() => api.saveWeight({ date: p.date, kg: p.kg, confirm: ['unusual_weight'] })));
  };
  return (
    <>
      <table class="ruled small weigh-list">
        <caption class="sr">{w.list}</caption>
        <thead>
          <tr>
            <th scope="col">{w.colDate}</th>
            <th scope="col" class="num">
              {w.colWeighed}
            </th>
            <th scope="col" class="num">
              {w.colTrend}
            </th>
            <th scope="col">
              <span class="sr">{t.common.delete}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {shown.map((p) => (
            <tr key={p.id}>
              <th scope="row">{dateText(p.date, props.today)}</th>
              <td class="num">{weightFig(p.kg)}</td>
              <td class="num ink-2">{weightFig(p.trend_kg)}</td>
              <td class="end">
                <button type="button" class="ib small" aria-label={w.deleteOn(dayMonth(p.date))} onClick={() => void remove(p)}>
                  <Icon name="xmark" size={12} />
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {list.length > shown.length && (
        <button type="button" class="more-btn text-btn" onClick={() => setAll(true)}>
          {w.showAll(list.length)}
        </button>
      )}
    </>
  );
}

const KINDS: MeasurementKind[] = ['waist', 'hips', 'chest', 'arm', 'thigh'];
function Measures(props: { from: string; to: string }) {
  const w = t.weight;
  const hidden = useHidden();
  const today = useToday();
  const list = useQuery(`measurements:${props.from}:${props.to}`, () => api.measurements(props.from, props.to)).data ?? [];
  const [adding, setAdding] = useState(false);
  const [kind, setKind] = useState<MeasurementKind>('waist');
  const [size, setSize] = useState<number | null>(null);
  const [tried, setTried] = useState(false);
  // With weight hidden the sizes of a body stay out of sight too.
  if (hidden.weight) return null;
  const groups = KINDS.map((k) => ({ k, all: list.filter((m) => m.kind === k).sort((a, b) => (a.date < b.date ? -1 : 1)) })).filter((g) => g.all.length);
  const save = async () => {
    if (!size) return setTried(true);
    if (!(await act(() => api.saveMeasurement({ date: today, kind, cm: fromLength(size) })))) return;
    setAdding(false);
    setSize(null);
    setTried(false);
    toast(t.common.saved);
  };
  return (
    <section class="section">
      <h2 class="t-head">{w.measurements}</h2>
      {groups.length > 0 && (
        <table class="ruled small weigh-list">
          <thead>
            <tr>
              <th scope="col">{w.kind}</th>
              <th scope="col" class="num">
                {w.last}
              </th>
              <th scope="col" class="num">
                {w.change}
              </th>
              <th scope="col">
                <span class="sr">{t.common.delete}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {groups.map(({ k, all }) => {
              const last = all[all.length - 1];
              const by = last.cm - all[0].cm;
              return (
                <tr key={k}>
                  <th scope="row">
                    {w.kinds[k]}
                    <small class="under">{dateText(last.date, today)}</small>
                  </th>
                  <td class="num">{lengthText(last.cm)}</td>
                  <td class="num ink-2">
                    {all.length > 1 ? (
                      <>
                        {by > 0 ? '+' : by < 0 ? '−' : ''}
                        {lengthText(Math.abs(by))}
                        <small class="under">{w.since(dayMonthShort(all[0].date))}</small>
                      </>
                    ) : (
                      t.common.none
                    )}
                  </td>
                  <td class="end">
                    <button
                      type="button"
                      class="ib small"
                      aria-label={w.deleteMeasurement(w.kinds[k])}
                      onClick={async () => {
                        if (await done(() => api.deleteMeasurement(last.id)))
                          toast(w.measurementDeleted, () => act(() => api.saveMeasurement({ date: last.date, kind: k, cm: last.cm })));
                      }}
                    >
                      <Icon name="xmark" size={12} />
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      {adding ? (
        <form
          class="line-form"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <Select label={w.kind} value={kind} options={KINDS.map((v) => ({ value: v, label: w.kinds[v] }))} onChange={setKind} />
          <NumberField label={w.size} unit={lengthUnit()} decimals={1} value={size} onChange={setSize} autofocus error={tried && !size && t.error.field.required} />
          <button type="submit" class="btn">
            {t.common.save}
          </button>
        </form>
      ) : (
        <button type="button" class="add-link" onClick={() => setAdding(true)}>
          <Icon name="plus" size={14} />
          {w.addMeasurement}
        </button>
      )}
    </section>
  );
}

function Burned() {
  const w = t.weight;
  const hidden = useHidden();
  const today = useToday();
  const list = useQuery('plan', api.plan).data?.checkins ?? [];
  if (!list.length || hidden.calories) return null;
  return (
    <section class="section">
      <h2 class="t-head">{w.burn}</h2>
      <table class="ruled small weigh-list">
        <thead>
          <tr>
            <th scope="col">{w.colDate}</th>
            <th scope="col" class="num">
              {w.measured}
            </th>
            <th scope="col" class="num">
              {w.used}
            </th>
          </tr>
        </thead>
        <tbody>
          {list.map((c) => (
            <tr key={c.id}>
              <th scope="row">{dateText(c.date, today)}</th>
              <td class="num">{energyText(c.measured_tdee_kcal)}</td>
              <td class="num ink-2">{energyText(c.tdee_kcal)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p class="hint chart-hint">{w.burnHint}</p>
    </section>
  );
}

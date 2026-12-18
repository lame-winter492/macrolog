// What belongs to a day besides food: exercise, water, weight, and whether the day is complete.
import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { act, done, fail } from '../actions';
import { api, type Day, type DayMark, type DiaryDate, type Exercise, type Notice, type Warning } from '../api';
import { AskDialog } from '../components/Dialogs';
import { EnergyField, NumberField, Segments, Select, TextField, WeightField } from '../components/Fields';
import { energyFig, isHidden, useHidden, weightFig } from '../components/figures';
import { Icon } from '../components/Icon';
import { Menu } from '../components/Menu';
import { Sheet, SheetHead } from '../components/Sheet';
import { toast } from '../components/Toast';
import { asApiError, changed, useQuery, useSettings, useToday } from '../data';
import { dateText, weekday } from '../dates';
import { energyText, millilitres, num, percent, weightText } from '../format';
import { activityName, exerciseName, t } from '../strings';

// ---- notices ----

const ORDER: Notice['kind'][] = ['care', 'checkin_due', 'partial_days'];

/** Care remains prominent. Routine reminders can sit below the meals. */
export function useDayNotice(date: DiaryDate | undefined) {
  const today = useToday();
  const list = useQuery(date === today ? 'notices' : null, api.notices).data;
  return date === today ? ORDER.map((kind) => list?.find((notice) => notice.kind === kind)).find(Boolean) : undefined;
}

export function Notices({ notice: n }: { notice: Notice }) {
  const [open, setOpen] = useState(false);
  const dismiss = () => void done(() => api.dismissNotice(n.kind));
  return (
    <aside class={n.kind === 'care' ? 'note notice' : 'note notice routine-notice'}>
      <div class="text">
        {n.kind === 'care' && (
          <>
            <p>{t.care[n.reason]}</p>
            <Helplines lines={n.helplines} />
            <p class="ink-2">{n.helplines.length ? t.care.orDoctor : t.care.doctor}</p>
          </>
        )}
        {n.kind === 'checkin_due' && (
          <p>
            {t.today.notice.checkin}.{' '}
            <a class="text-btn" href="#/plan">
              {t.today.notice.checkinAction}
            </a>
          </p>
        )}
        {n.kind === 'partial_days' && (
          <>
            <p>
              {t.today.notice.partial(n.dates.length)}.{' '}
              {!open && (
                <button type="button" class="text-btn" onClick={() => setOpen(true)}>
                  {t.today.notice.partialAction}
                </button>
              )}
            </p>
            {open && <PartialDays dates={n.dates} />}
          </>
        )}
      </div>
      <button type="button" class="ib small" aria-label={t.common.close} onClick={dismiss}>
        <Icon name="xmark" size={14} />
      </button>
    </aside>
  );
}

export function Helplines(props: { lines: { name: string; phone: string; url: string | null }[] }) {
  return (
    <ul class="helplines">
      {props.lines.map((h) => (
        <li key={h.phone}>
          {h.url ? (
            <a class="text-btn" href={h.url} target="_blank" rel="noreferrer">
              {h.name}
            </a>
          ) : (
            h.name
          )}
          <a class="text-btn num" href={`tel:${h.phone.replace(/[^+\d]/g, '')}`} aria-label={t.care.call(h.name)}>
            {h.phone}
          </a>
        </li>
      ))}
    </ul>
  );
}

/** "Was this the whole day?" for each day that looks partly logged. */
export function PartialDays(props: { dates: DiaryDate[] }) {
  const today = useToday();
  const c = t.plan.checkin;
  return (
    <div class="partial-days">
      <p class="ink-2">{c.partialTitle}</p>
      <ul>
        {props.dates.map((d) => {
          const name = `${weekday(d)} ${dateText(d, today)}`;
          const mark = (m: DayMark) => void done(() => api.setDayMark(d, m));
          return (
            <li key={d}>
              <a class="text-btn" href={`#/day/${d}`}>
                {name}
              </a>
              <span class="actions">
                <button type="button" class="btn" aria-label={c.wholeDay(name, c.yes)} onClick={() => mark('complete')}>
                  {c.yes}
                </button>
                <button type="button" class="btn" aria-label={c.wholeDay(name, c.no)} onClick={() => mark('incomplete')}>
                  {c.no}
                </button>
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

// ---- under the table ----

function Extra(props: { title: string; children: ComponentChildren; class?: string }) {
  return (
    <section class={props.class ? `extra ${props.class}` : 'extra'}>
      <h2 class="t-head">{props.title}</h2>
      <div class="what">{props.children}</div>
    </section>
  );
}

export function DayExtras(props: { day: Day }) {
  const { day } = props;
  const s = useSettings();
  const future = day.not_counted_reason === 'future';
  const exercise = !future || day.exercises.length > 0;
  const water = s.water_enabled && !future;
  const weight = s.weigh_in_prompt && s.consent_at && !future;
  return (
    <div class="extras">
      {(exercise || water || weight) && (
        <details class="tracking-details">
          <summary><span>{t.today.tracking}</span><Icon name="chevron.down" size={16} /></summary>
          {exercise && <Exercises day={day} />}
          {water && <Water day={day} />}
          {weight && <WeighIn key={day.date} day={day} />}
        </details>
      )}
      {day.totals.kcal.of > 0 && <Mark day={day} />}
    </div>
  );
}

function Mark(props: { day: Day }) {
  const { day } = props;
  const m = t.today.mark;
  const auto = {
    today: m.autoToday,
    looks_partial: m.autoPartial,
    future: m.autoFuture,
    empty: m.autoPartial,
    incomplete: m.autoPartial,
  };
  const hint =
    day.mark === 'complete' ? m.completeHint
    : day.mark === 'incomplete' ? m.incompleteHint
    : day.counted ? m.autoCounted
    : auto[day.not_counted_reason ?? 'looks_partial'];
  return (
    <Extra title={m.title} class="mark-day">
      <Segments
        label={m.title}
        quietLabel
        value={day.mark}
        options={[
          { value: 'auto', label: m.auto },
          { value: 'complete', label: m.complete },
          { value: 'incomplete', label: m.incomplete },
        ]}
        onChange={(v: DayMark) => void done(() => api.setDayMark(day.date, v))}
      />
      <p class="hint">{hint}</p>
    </Extra>
  );
}

function Water(props: { day: Day }) {
  const { day } = props;
  const s = useSettings();
  const w = t.today.water;
  const add = async (ml: number) => {
    if (!(await done(() => api.addWater(day.date, ml)))) return;
    toast(w.added(millilitres(ml)), async () => {
      const now = await api.day(day.date);
      const last = [...now.water].reverse().find((x) => x.ml === ml);
      if (last) await done(() => api.deleteWater(last.id));
    });
  };
  return (
    <Extra title={w.title}>
      <div class="line">
        <span>{s.water_goal_ml ? w.of(num(day.water_ml), millilitres(s.water_goal_ml)) : millilitres(day.water_ml)}</span>
        <span class="actions">
          {[200, 300].map((ml) => (
            <button key={ml} type="button" class="btn" aria-label={w.addLabel(millilitres(ml))} onClick={() => void add(ml)}>
              {w.add(millilitres(ml))}
            </button>
          ))}
        </span>
      </div>
    </Extra>
  );
}

/** Saves a weigh-in; a big step from the trend is asked about first. */
export function useSaveWeight(date: DiaryDate, onSaved: () => void) {
  const [ask, setAsk] = useState<{ kg: number; w: Warning } | null>(null);
  const save = async (kg: number, sure = false) => {
    try {
      await api.saveWeight({ date, kg, confirm: sure ? ['unusual_weight'] : [] });
      changed();
      onSaved();
      if (isHidden().weight) toast(t.common.saved);
    } catch (e) {
      const err = asApiError(e);
      const w = err.details.warnings?.find((x) => x.code === 'unusual_weight');
      if (err.code === 'needs_confirmation' && w) setAsk({ kg, w });
      else fail(e);
    }
  };
  const c = t.weight;
  const dialog = (
    <AskDialog
      open={ask !== null}
      title={c.weighIn}
      stay={t.floor.back}
      go={c.unusualYes}
      onClose={() => setAsk(null)}
      onGo={() => ask && void save(ask.kg, true)}
    >
      <p>{ask && !isHidden().weight ? c.unusual(weightText(ask.kg), weightText(Number(ask.w.params.trend_kg))) : c.unusualHidden}</p>
    </AskDialog>
  );
  return { save, dialog };
}

function WeighIn(props: { day: Day }) {
  const { day } = props;
  const w = t.today.weigh;
  const [editing, setEditing] = useState(false);
  const [kg, setKg] = useState<number | null>(null);
  const { save, dialog } = useSaveWeight(day.date, () => setEditing(false));
  const hidden = useHidden();
  const submit = () => kg !== null && kg >= 20 && kg <= 400 && void save(kg);
  return (
    <Extra title={w.title}>
      {day.weight && !editing ? (
        <div class="line">
          <span>
            {hidden.weight ? (
              t.common.saved
            ) : (
              <>
                <b>{weightFig(day.weight.kg)}</b> <span class="ink-2">{w.trend(weightText(day.weight.trend_kg))}</span>
              </>
            )}
          </span>
          <button
            type="button"
            class="btn quiet"
            onClick={() => {
              setKg(hidden.weight ? null : day.weight!.kg);
              setEditing(true);
            }}
          >
            {w.change}
          </button>
        </div>
      ) : (
        <form
          class="line weigh"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <WeightField label={w.label} quietLabel value={kg} onChange={setKg} min={20} max={400} autofocus={editing} onEnter={submit} />
          <button type="submit" class="btn">
            {t.common.save}
          </button>
        </form>
      )}
      {dialog}
    </Extra>
  );
}

// ---- exercise ----

function Exercises(props: { day: Day }) {
  const { day } = props;
  const x = t.today.exercise;
  const hidden = useHidden();
  const [form, setForm] = useState<{ ex: Exercise | null } | null>(null);
  const remove = async (e: Exercise) => {
    if (!(await done(() => api.deleteExercise(e.id)))) return;
    toast(t.today.deleted(exerciseName(e)), () => act(() => api.saveExercise(draftOf(e, null))));
  };
  return (
    <Extra title={x.title}>
      {day.exercises.length > 0 && (
        <ul class="exercises">
          {day.exercises.map((e) => (
            <li key={e.id}>
              <button type="button" class="row-open" onClick={() => setForm({ ex: e })}>
                <span class="name">{exerciseName(e)}</span>
                <span class="ink-3">
                  {[
                    e.duration_min !== null && x.minutes(num(e.duration_min)),
                    !hidden.calories && e.credit_kcal > 0 && energyFig(e.net_kcal),
                  ]
                    .filter(Boolean)
                    .join(', ')}
                </span>
              </button>
              <span class="ink-2 num">
                {e.credit_kcal > 0 ? !hidden.calories && `+${energyText(e.credit_kcal)}` : (
                  <>
                    {!hidden.calories && <>{energyFig(e.net_kcal)}, </>}
                    {x.included}
                  </>
                )}
              </span>
              <Menu
                small
                label={t.common.moreFor(exerciseName(e))}
                items={[
                  { label: t.common.edit, icon: 'pencil', onSelect: () => setForm({ ex: e }) },
                  { label: t.common.delete, icon: 'trash', danger: true, onSelect: () => void remove(e) },
                ]}
              />
            </li>
          ))}
        </ul>
      )}
      <button type="button" class="add-link" onClick={() => setForm({ ex: null })}>
        <Icon name="plus" size={14} />
        {x.add}
      </button>
      <ExerciseForm day={day} request={form} onClose={() => setForm(null)} />
    </Extra>
  );
}
const draftOf = (e: Exercise, id: number | null) => ({
  id,
  date: e.date,
  activity_code: e.activity_code,
  name: e.name,
  met: e.met,
  duration_min: e.duration_min,
  active_kcal: e.met !== null && e.duration_min !== null ? null : e.net_kcal,
});

const OWN = 'own';
function ExerciseForm(props: { day: Day; request: { ex: Exercise | null } | null; onClose: () => void }) {
  const { day, request } = props;
  const x = t.today.exercise;
  const open = request !== null;
  const s = useSettings();
  const list = useQuery(open ? 'activities' : null, api.activities).data ?? [];
  const weightKnown = useQuery(open ? 'plan' : null, api.plan).data;
  const noWeight = weightKnown !== undefined && weightKnown.weight_kg === null;
  const [code, setCode] = useState('17190');
  const [name, setName] = useState('');
  const [met, setMet] = useState<number | null>(null);
  const [min, setMin] = useState<number | null>(30);
  const [kcal, setKcal] = useState<number | null>(null);
  const [how, setHow] = useState<'time' | 'watch'>('time');
  const [tried, setTried] = useState(false);
  useEffect(() => {
    if (!request) return;
    const e = request.ex;
    setTried(false);
    setCode(e ? (e.activity_code ?? OWN) : '17190');
    setName(e && !e.activity_code ? e.name : '');
    setMet(e?.met ?? null);
    setMin(e ? e.duration_min : 30);
    setKcal(e && e.met === null ? e.net_kcal : null);
    setHow(e && (e.met === null || e.duration_min === null) ? 'watch' : 'time');
  }, [request]);

  const own = code === OWN;
  const watch = how === 'watch' || noWeight;
  const picked = list.find((a) => a.code === code);
  const need = (bad: boolean) => tried && bad && t.error.field.required;
  const submit = async () => {
    setTried(true);
    const m = own ? met : (picked?.met ?? null);
    if (own && !name.trim()) return;
    if (watch ? !kcal : !min || !m) return;
    const saved = await act(() =>
      api.saveExercise({
        id: request?.ex?.id ?? null,
        date: day.date,
        activity_code: own ? null : code,
        name: own ? name.trim() : (picked?.name ?? ''),
        met: watch ? null : m,
        duration_min: min,
        active_kcal: watch ? kcal : null,
      }),
    );
    if (saved) props.onClose();
  };
  return (
    <Sheet open={open} onClose={props.onClose} label={x.title}>
      <SheetHead title={request?.ex ? x.title : x.add} onClose={props.onClose} />
      <form
        class="sheet-form"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <div class="sheet-body stack">
          <Select
            label={x.what}
            value={code}
            options={[...list.map((a) => ({ value: a.code, label: activityName(a) })), { value: OWN, label: x.own }]}
            onChange={setCode}
          />
          {own && <TextField label={x.name} value={name} onChange={setName} error={need(!name.trim())} autofocus />}
          {noWeight ? (
            <p class="hint">{x.noWeight}</p>
          ) : (
            <Segments
              label={x.how}
              value={how}
              options={[
                { value: 'time', label: x.byTime },
                { value: 'watch', label: x.byWatch },
              ]}
              onChange={setHow}
            />
          )}
          {watch ? (
            <EnergyField label={x.watch} hint={x.watchHint} value={kcal} onChange={setKcal} min={1} max={10000} error={need(!kcal)} />
          ) : (
            <>
              <NumberField label={x.duration} value={min} onChange={setMin} decimals={0} unit="min" min={1} max={1440} error={need(!min)} />
              {own && <NumberField label={x.met} hint={x.metHint} value={met} onChange={setMet} decimals={1} min={1} max={25} error={need(!met)} />}
            </>
          )}
          {day.exercise_model && (
            <p class="hint">{day.exercise_model === 'low_pal' ? x.creditHint(percent(s.exercise_share_pct)) : x.staticHint}</p>
          )}
        </div>
        <footer class="sheet-foot">
          <button type="submit" class="btn primary wide">
            {request?.ex ? t.common.save : t.common.add}
          </button>
        </footer>
      </form>
    </Sheet>
  );
}

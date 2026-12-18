// The daily target: where it comes from, how the week is spread, and what a check-in says.
import { useEffect, useRef, useState } from 'preact/hooks';
import { act, fail } from '../actions';
import { api, type Checkin, type PlanCalc, type PlanState, type Target, type TargetDraft, type Warning } from '../api';
import { EnergyField, NumberField, focusInvalid } from '../components/Fields';
import { Reveal, revealed, useHidden, usePlanHidden, weightDeltaFig } from '../components/figures';
import { Icon } from '../components/Icon';
import { Sheet, SheetHead } from '../components/Sheet';
import { ErrorState, Loading } from '../components/States';
import { toast } from '../components/Toast';
import { WeekShift } from '../components/WeekShift';
import { useQuery, useSettings, useToday } from '../data';
import { dateText, dayMonth, weekday } from '../dates';
import { energy, energyText, energyUnit } from '../format';
import { t } from '../strings';
import { Discard, warningText } from './FoodForm';
import {
  AboutYou,
  Ledger,
  PlanNotes,
  Split,
  YourDays,
  YourGoal,
  draftFrom,
  emptyProfile,
  profileOf,
  useCalc,
  useSafeSave,
  weightOk,
  type Draft,
} from './ProfileParts';

export default function Plan(_: { route: string }) {
  const s = useSettings();
  const q = useQuery('plan', api.plan);
  const [open, setOpen] = useState<'edit' | 'hand' | null>(null);
  const h = usePlanHidden();
  const hidden = useHidden();
  const shown = revealed.use();
  useEffect(() => () => revealed.set(false), []);
  const p = t.plan;
  const head = (
    <header class="page-head may-wrap">
      <h1 class="t-title">{p.title}</h1>
      {q.data?.target && s.consent_at && (
        <div class="actions">
          {(hidden.calories || hidden.macros) && (
            <button type="button" class="btn quiet" onClick={() => revealed.set(!shown)}>
              {shown ? t.common.hideNumbers : t.common.showNumbers}
            </button>
          )}
          <button type="button" class="btn" onClick={() => setOpen('hand')}>
            {p.byHand}
          </button>
          <button type="button" class="btn" onClick={() => setOpen('edit')}>
            {p.edit}
          </button>
        </div>
      )}
    </header>
  );
  if (!s.consent_at)
    return (
      <div class="page">
        {head}
        <div class="quiet-state">
          <h2 class="t-head">{p.closedTitle}</h2>
          <p>{p.closed}</p>
          <div class="actions">
            <a class="btn primary" href="#/consent">
              {p.agree}
            </a>
          </div>
        </div>
      </div>
    );
  const st = q.data;
  return (
    <div class="page">
      {head}
      {q.error ? (
        <ErrorState error={q.error} retry={q.retry} />
      ) : !st ? (
        <Loading slow={q.slow} />
      ) : !st.target ? (
        <div class="quiet-state">
          <p>{p.noTarget}</p>
          <div class="actions">
            <button type="button" class="btn primary" onClick={() => setOpen('edit')}>
              {p.workOut}
            </button>
            <button type="button" class="btn" onClick={() => setOpen('hand')}>
              {p.byHand}
            </button>
          </div>
        </div>
      ) : (
        <div class="plan-grid">
          <div>
            <Now target={st.target} state={st} />
            {st.calc && st.profile && !h.calories && (
              <section class="section">
                <h2 class="t-head">{st.calc.target_kcal === st.target.kcal ? p.how : p.byDetails}</h2>
                <Ledger calc={st.calc} profile={st.profile} measuredOn={st.checkins[0] && dayMonth(st.checkins[0].date)} />
              </section>
            )}
          </div>
          <div>
            <CheckinPart state={st} />
            <Week key={`${st.target.id}:${st.target.weekday_shift_kcal}`} target={st.target} state={st} />
            <Earlier state={st} />
          </div>
        </div>
      )}
      {st && <EditPlan open={open === 'edit'} state={st} onClose={() => setOpen(null)} />}
      {st && <ByHand open={open === 'hand'} state={st} onClose={() => setOpen(null)} />}
    </div>
  );
}

function Now(props: { target: Target; state: PlanState }) {
  const { target } = props;
  const h = usePlanHidden();
  const today = useToday();
  const p = t.plan;
  // A target that was carried over has no real start.
  const since = target.valid_from < '1971' ? p.migrated : p.sinceBy(dateText(target.valid_from, today), p.origin[target.origin]);
  return (
    <section>
      {h.calories ? (
        <p class="t-large">{p.hiddenIntro}</p>
      ) : (
        <div class="plan-figure">
          <span class="t-day">{energy(target.kcal)}</span>
          <span class="t-large ink-2">{p.aDay(energyUnit())}</span>
        </div>
      )}
      <p class="ink-3 since">{since}</p>
      <Split of={target} />
    </section>
  );
}

const ZERO = [0, 0, 0, 0, 0, 0, 0];
function Week(props: { target: Target; state: PlanState }) {
  const { target } = props;
  const h = usePlanHidden();
  const saved = target.weekday_shift_kcal.length === 7 ? target.weekday_shift_kcal : ZERO;
  const [shift, setShift] = useState(saved);
  const { save, dialog, refused, clear } = useSafeSave(props.state.profile?.sex_for_calc);
  const pct = target.split_pct;
  const same = shift.every((v, i) => v === saved[i]);
  const p = t.plan;
  return (
    <section class="section">
      <div class="section-head">
        <h2 class="t-head">{p.weekdays}</h2>
        {shift.some(Boolean) && (
          <button type="button" class="text-btn" onClick={() => (clear(), setShift(ZERO))}>
            {p.weekdaysReset}
          </button>
        )}
      </div>
      <p class="hint">{p.weekdaysHint}</p>
      <WeekShift
        base={target.kcal}
        share={{ protein: pct.protein / 100, carbs: pct.carbs / 100, fat: pct.fat / 100, other: 0, unknown: 0 }}
        value={shift}
        onChange={(v) => {
          clear();
          setShift(v);
        }}
        hidden={h.calories}
      />
      <PlanNotes warnings={refused} />
      {!same && (
        <div class="actions save-week">
          <button
            type="button"
            class="btn primary"
            onClick={() =>
              void save(
                (confirm) => api.saveTarget({ ...plain(target), weekday_shift_kcal: shift }, confirm),
                () => toast(p.saved),
              )
            }
          >
            {p.weekdaysSave}
          </button>
          <button type="button" class="btn" onClick={() => (clear(), setShift(saved))}>
            {t.common.cancel}
          </button>
        </div>
      )}
      {dialog}
    </section>
  );
}
const plain = (x: TargetDraft): TargetDraft => ({
  kcal: x.kcal,
  protein_g: x.protein_g,
  carbs_g: x.carbs_g,
  fat_g: x.fat_g,
  weekday_shift_kcal: x.weekday_shift_kcal,
});

function Earlier(props: { state: PlanState }) {
  const h = usePlanHidden();
  const today = useToday();
  const p = t.plan;
  const list = props.state.history.filter((x) => x.id !== props.state.target?.id);
  if (!list.length) return null;
  return (
    <section class="section">
      <h2 class="t-head">{p.earlier}</h2>
      <ul class="plain-rows">
        {list.map((x) => (
          <li key={x.id}>
            <span class="name">
              {x.valid_from < '1971' ? p.migrated : dateText(x.valid_from, today)}
              {x.valid_from >= '1971' && <small class="under">{p.origin[x.origin]}</small>}
            </span>
            {!h.calories && <span class="num kcal">{energyText(x.kcal)}</span>}
          </li>
        ))}
      </ul>
    </section>
  );
}

// ---- check-in ----

/** "Was this the whole day?" for days that look as if something is missing. */
export function WholeDays(props: { dates: string[] }) {
  const c = t.plan.checkin;
  if (!props.dates.length) return null;
  return (
    <div class="whole-days">
      <h3 class="t-head">{c.partialTitle}</h3>
      <ul class="plain-rows">
        {props.dates.map((d) => (
          <li key={d}>
            <a class="name" href={`#/day/${d}`}>
              {weekday(d)}, {dayMonth(d)}
            </a>
            {(['yes', 'no'] as const).map((a) => (
              <button
                key={a}
                type="button"
                class="text-btn"
                aria-label={c.wholeDay(dayMonth(d), c[a])}
                onClick={() => void act(() => api.setDayMark(d, a === 'yes' ? 'complete' : 'incomplete'))}
              >
                {c[a]}
              </button>
            ))}
          </li>
        ))}
      </ul>
    </div>
  );
}

function CheckinPart(props: { state: PlanState }) {
  const c = t.plan.checkin;
  const today = useToday();
  const x = props.state.checkin;
  const need = (n: number, text: string, done: string) => (
    <li class={n ? undefined : 'ink-3'}>
      <Icon name={n ? 'arrow.right' : 'checkmark'} size={14} />
      {n ? text : done}
    </li>
  );
  return (
    <section class="section checkin">
      <h2 class="t-head">{c.title}</h2>
      {x.state === 'no_plan' && <p class="ink-2">{c.noPlan}</p>}
      {x.state === 'waiting' && <p class="ink-2">{c.waiting(dateText(x.next, today))}</p>}
      {x.state === 'collecting' && (
        <>
          <p>{c.collecting}</p>
          <ul class="needs">
            {need(x.logged_days_needed, c.logged(x.logged_days_needed), c.loggedDone)}
            {need(x.weigh_ins_needed, c.weighIns(x.weigh_ins_needed), c.weighInsDone)}
            {need(x.span_days_needed, c.span(x.span_days_needed), c.spanDone)}
          </ul>
          <p class="hint">{c.collectingHint}</p>
          <WholeDays dates={x.partial_dates} />
        </>
      )}
      {x.state === 'implausible' && (
        <>
          <p>{c.implausible}</p>
          <WholeDays dates={x.partial_dates} />
        </>
      )}
      {x.state === 'due' && <Proposal c={x.proposal} state={props.state} />}
    </section>
  );
}

function Proposal(props: { c: Checkin; state: PlanState }) {
  const { c, state } = props;
  const s = t.plan.checkin;
  const h = usePlanHidden();
  const { save, dialog, refused } = useSafeSave(state.profile?.sex_for_calc);
  const same = c.target.kcal === c.previous_target_kcal;
  const delta = weightDeltaFig(c.weight_change_kg);
  const still = Math.abs(c.weight_change_kg) < 0.05;
  const down = c.weight_change_kg < 0;
  const weight = still ? s.steady : delta === null ? (down ? s.goingDown : s.goingUp) : down ? s.down(delta) : s.up(delta);
  const answer = (decision: 'accept' | 'keep') =>
    void save(
      (confirm) => api.answerCheckin(decision, confirm),
      () => toast(decision === 'accept' && !same ? s.accepted : s.kept),
    );
  const line = (label: string, figure: string | null, note?: string | false | null) => (
    <tr>
      <th scope="row">{label}</th>
      <td class="num">{figure}</td>
      <td class="why">{note}</td>
    </tr>
  );
  return (
    <>
      <table class="ledger narrow">
        <tbody>
          {!h.calories && line(s.ate, energyText(c.avg_intake_kcal), s.ateNote(c.counted_days))}
          {line(s.weightDid, weight, s.weightNote(dayMonth(c.window_from), dayMonth(c.window_to), c.weigh_ins))}
          {!h.calories && line(s.burn, energyText(c.measured_tdee_kcal), s.burnNote(energyText(c.tdee_kcal)))}
          {!h.calories && !same && line(s.newTarget, energyText(c.target.kcal), c.capped && s.cappedNote(energyText(150)))}
        </tbody>
      </table>
      {c.held && (
        <p class="held">
          {s.held} <a href="#/settings/support">{t.settings.helplines}</a>
        </p>
      )}
      {same ? (
        <>
          {!c.held && <p class="held">{s.same}</p>}
          <div class="actions">
            <button type="button" class="btn primary" onClick={() => answer('accept')}>
              {s.ok}
            </button>
          </div>
        </>
      ) : (
        <>
          {!h.calories && (
            <div class="versus">
              <div>
                <span class="t-small ink-3">{s.now}</span>
                <b class="t-title">{energy(c.previous_target_kcal)}</b>
              </div>
              <Icon name="arrow.right" size={18} />
              <div>
                <span class="t-small ink-3">{s.proposed}</span>
                <b class="t-title">{energy(c.target.kcal)}</b>
              </div>
            </div>
          )}
          <PlanNotes warnings={refused} />
          <div class="actions">
            <button type="button" class="btn primary" onClick={() => answer('accept')}>
              {s.use(h.calories ? null : energy(c.target.kcal))}
            </button>
            <button type="button" class="btn" onClick={() => answer('keep')}>
              {s.keep(h.calories ? null : energy(c.previous_target_kcal))}
            </button>
          </div>
        </>
      )}
      {dialog}
    </>
  );
}

// ---- edit ----

function useGuarded(open: boolean) {
  const [dirty, setDirty] = useState(false);
  const [asking, setAsking] = useState(false);
  useEffect(() => setDirty(false), [open]);
  return {
    touch: () => setDirty(true),
    guard: () => {
      if (dirty) setAsking(true);
      return dirty;
    },
    asking,
    stop: () => setAsking(false),
  };
}

function EditPlan(props: { open: boolean; state: PlanState; onClose: () => void }) {
  const g = useGuarded(props.open);
  return (
    <>
      <Sheet open={props.open} onClose={props.onClose} guard={g.guard} kind="broad" label={t.plan.edit}>
        {props.open && <EditForm state={props.state} onDirty={g.touch} onDone={props.onClose} onClose={() => g.guard() || props.onClose()} />}
      </Sheet>
      <Discard open={g.asking} onClose={g.stop} onGo={props.onClose} />
    </>
  );
}

function EditForm(props: { state: PlanState; onDirty: () => void; onDone: () => void; onClose: () => void }) {
  const { state } = props;
  const today = useToday();
  const hidden = useHidden();
  const h = usePlanHidden();
  const form = useRef<HTMLFormElement>(null);
  const noWeight = hidden.weight && state.weight_kg !== null;
  const [d, setD] = useState<Draft>(() => {
    const start = state.profile ? draftFrom(state.profile, null) : { ...emptyProfile(), weight: null };
    // Left empty, the trend is used and no weigh-in is written.
    return start;
  });
  const [tried, setTried] = useState(false);
  const calc = useCalc(d, state.weight_kg !== null);
  const { save, dialog, refused, clear } = useSafeSave(d.sex);
  const set = (c: Partial<Draft>) => {
    props.onDirty();
    clear();
    setD((x) => ({ ...x, ...c }));
  };
  const needWeight = state.weight_kg === null && !weightOk(d);
  const submit = async () => {
    if (!profileOf(d, today) || needWeight || !d.job || !calc || form.current?.querySelector('[aria-invalid="true"]')) {
      setTried(true);
      requestAnimationFrame(() => focusInvalid(form.current));
      return;
    }
    const shift = state.target?.weekday_shift_kcal;
    await save(
      (confirm) => api.savePlan({ profile: calc.profile, weight_kg: calc.weight_kg, weekday_shift_kcal: shift, confirm }),
      () => {
        toast(t.plan.saved);
        props.onDone();
      },
    );
  };
  const part = { d, set, tried, calc };
  const c: PlanCalc | undefined = calc?.calc;
  const steps = t.onboarding.steps;
  return (
    <>
      <SheetHead title={t.plan.edit} onClose={props.onClose} />
      <form
        ref={form}
        class="sheet-form"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <div class="sheet-body plan-form">
          <div class="plan-fields">
            <section class="stack">
              <h3 class="t-head">{steps.you}</h3>
              <AboutYou {...part} tried={tried} noWeight={noWeight} trend={state.weight_kg} />
            </section>
            <section class="stack">
              <h3 class="t-head">{steps.days}</h3>
              <YourDays {...part} />
            </section>
            <section class="stack">
              <h3 class="t-head">{steps.goal}</h3>
              <YourGoal {...part} fat hideWeight={hidden.weight} />
            </section>
          </div>
          <aside class="plan-live">
            {calc && c ? (
              <>
                <Reveal when={h.calories || h.macros}>{null}</Reveal>
                {!h.calories && (
                  <div class="plan-figure">
                    <span class="t-title">{energy(c.target_kcal)}</span>
                    <span class="ink-2">{t.plan.aDay(energyUnit())}</span>
                  </div>
                )}
                <Split of={c} />
                <PlanNotes warnings={refused.length ? refused : c.warnings} />
                <Ledger calc={c} profile={calc.profile} measuredOn={state.checkins[0] && dayMonth(state.checkins[0].date)} />
              </>
            ) : (
              <p class="ink-3">{t.plan.noTarget}</p>
            )}
          </aside>
        </div>
        <footer class="sheet-foot plan-foot">
          {c && !h.calories && (
            <span class="foot-figure">
              <b class="t-large">{energy(c.target_kcal)}</b> <span class="t-small ink-2">{t.plan.aDay(energyUnit())}</span>
            </span>
          )}
          <button type="submit" class="btn primary wide">
            {t.plan.save}
          </button>
        </footer>
      </form>
      {dialog}
    </>
  );
}

// ---- by hand ----

function ByHand(props: { open: boolean; state: PlanState; onClose: () => void }) {
  const g = useGuarded(props.open);
  return (
    <>
      <Sheet open={props.open} onClose={props.onClose} guard={g.guard} kind="form" label={t.plan.byHand}>
        {props.open && <HandForm state={props.state} onDirty={g.touch} onDone={props.onClose} onClose={() => g.guard() || props.onClose()} />}
      </Sheet>
      <Discard open={g.asking} onClose={g.stop} onGo={props.onClose} />
    </>
  );
}

type Macro = 'protein' | 'carbs' | 'fat';
interface Typed {
  field: 'kcal' | Macro;
  as: 'amount' | 'percent';
  value: number | null;
}
function HandForm(props: { state: PlanState; onDirty: () => void; onDone: () => void; onClose: () => void }) {
  const { state } = props;
  const h = t.plan.hand;
  const start = state.target ? plain(state.target) : null;
  const [now, setNow] = useState<{ target: TargetDraft; pct: Target['split_pct']; warnings: Warning[] } | null>(
    start && state.target ? { target: start, pct: state.target.split_pct, warnings: [] } : null,
  );
  // What is being typed stays as typed; only the other fields follow.
  const [typed, setTyped] = useState<Typed | null>(null);
  const [tried, setTried] = useState(false);
  const turn = useRef(0);
  const form = useRef<HTMLFormElement>(null);
  const { save, dialog, refused, clear } = useSafeSave(state.profile?.sex_for_calc);

  const put = async (x: Typed) => {
    props.onDirty();
    clear();
    setTyped(x);
    if (x.value === null || (x.field === 'kcal' && x.value < 1)) return;
    const mine = ++turn.current;
    const step = (target: TargetDraft, field: Typed['field'], value: number, as: Typed['as']) => api.balanceTarget({ target, field, value, as });
    try {
      let r;
      if (now) r = await step(now.target, x.field, x.value, x.as);
      else {
        // The first figure on an empty form: a common split to start from.
        r = await step({ kcal: x.value, protein_g: 0, carbs_g: 0, fat_g: 0, weekday_shift_kcal: ZERO }, 'protein', 20, 'percent');
        r = await step(r.target, 'fat', 30, 'percent');
      }
      if (mine === turn.current) setNow({ target: r.target, pct: r.split_pct, warnings: r.warnings });
    } catch (e) {
      fail(e);
    }
  };
  const value = (field: Typed['field'], as: Typed['as']): number | null => {
    if (typed && typed.field === field && typed.as === as) return typed.value;
    if (!now) return null;
    if (field === 'kcal') return now.target.kcal;
    return as === 'percent' ? now.pct[field] : Math.round(now.target[`${field}_g`]);
  };
  const submit = () => {
    if (!now || typed?.value === null || form.current?.querySelector('[aria-invalid="true"]')) {
      setTried(true);
      requestAnimationFrame(() => focusInvalid(form.current));
      return;
    }
    void save(
      (confirm) => api.saveTarget({ ...now.target, kcal: Math.round(now.target.kcal) }, confirm),
      () => {
        toast(t.plan.targetSaved);
        props.onDone();
      },
    );
  };
  const low = now?.warnings.filter((w) => w.severity === 'confirm') ?? [];
  return (
    <>
      <SheetHead title={t.plan.byHand} onClose={props.onClose} />
      <form
        ref={form}
        class="sheet-form"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <div class="sheet-body stack" onBlurCapture={() => typed?.value !== null && setTyped(null)}>
          <p class="ink-2">{h.hint}</p>
          <div class="hand">
            <EnergyField
              label={h.energy}
              autofocus={!now}
              value={value('kcal', 'amount')}
              onChange={(v) => void put({ field: 'kcal', as: 'amount', value: v })}
              error={tried && !now && t.error.field.required}
            />
            {now && <Split of={{ ...now.target, split_pct: now.pct }} />}
            <div class="hand-table">
              <span />
              <span class="t-small ink-3 num">{h.amount}</span>
              <span class="t-small ink-3 num">{h.percent}</span>
              {(['protein', 'carbs', 'fat'] as const).map((m) => (
                <div class="hand-row" key={m}>
                  <span>{t.macro[m]}</span>
                  <NumberField label={h.gramsOf(t.macro[m])} quietLabel unit="g" decimals={1} value={value(m, 'amount')} onChange={(v) => void put({ field: m, as: 'amount', value: v })} />
                  <NumberField label={h.percentOf(t.macro[m])} quietLabel unit="%" decimals={0} value={value(m, 'percent')} onChange={(v) => void put({ field: m, as: 'percent', value: v })} />
                </div>
              ))}
            </div>
          </div>
          {low.map((w) => (
            <p class="ink-2" key={w.code}>
              {warningText(w)}
            </p>
          ))}
          <PlanNotes
            warnings={refused.length ? refused : (now?.warnings ?? [])}
            onTake={(kcal) => {
              setTyped(null);
              void put({ field: 'kcal', as: 'amount', value: Math.ceil(kcal / 10) * 10 }).then(() => setTyped(null));
            }}
          />
        </div>
        <footer class="sheet-foot">
          <button type="submit" class="btn primary wide">
            {h.save}
          </button>
        </footer>
      </form>
      {dialog}
    </>
  );
}

// What the plan asks and shows. Onboarding asks it step by step, "Edit plan" all on one page.
import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import { fail } from '../actions';
import { api, type Goal, type Job, type PlanCalc, type Profile, type SexForCalc, type Warning, type WarningCode } from '../api';
import { AskDialog } from '../components/Dialogs';
import { Check, Choices, HeightField, NumberField, Segments, Select, WeightField } from '../components/Fields';
import { usePlanHidden } from '../components/figures';
import { asApiError, changed, updateSettings, useDebounced, useQuery, useSettings, useToday } from '../data';
import { monthNames } from '../dates';
import { energy, energyText, gramsTotal, heightText, num, percent, weightDelta, weightText } from '../format';
import { t } from '../strings';
import { warningText } from './FoodForm';

export interface Draft {
  sex: SexForCalc | null;
  year: number | null;
  month: number;
  height: number | null;
  weight: number | null;
  knowsFat: boolean;
  bodyFat: number | null;
  pregnancy: Profile['pregnancy'];
  job: Job | null;
  leisure: boolean;
  sport: number;
  model: Profile['exercise_model'];
  goal: Goal;
  rate: number;
  goalWeight: number | null;
  /** null follows the suggestion for the sport days. */
  protein: number | null;
  ownProtein: boolean;
  fatPct: number;
}
export const emptyProfile = (): Draft => ({
  sex: null,
  year: null,
  month: 1,
  height: null,
  weight: null,
  knowsFat: false,
  bodyFat: null,
  pregnancy: 'none',
  job: null,
  leisure: false,
  sport: 0,
  model: 'static',
  goal: 'maintain',
  rate: 0.5,
  goalWeight: null,
  protein: null,
  ownProtein: false,
  fatPct: 30,
});
const PROTEINS = [0.8, 1.2, 1.6];
export const draftFrom = (p: Profile, weight: number | null): Draft => ({
  sex: p.sex_for_calc,
  year: p.birth_year,
  month: p.birth_month,
  height: p.height_cm,
  weight: weight === null ? null : Math.round(weight * 10) / 10,
  knowsFat: p.body_fat_pct !== null,
  bodyFat: p.body_fat_pct,
  pregnancy: p.pregnancy,
  job: p.job,
  leisure: p.active_leisure,
  sport: p.sport_days,
  model: p.exercise_model,
  goal: p.goal,
  rate: p.rate_kg_per_week || 0.5,
  goalWeight: p.goal_weight_kg,
  protein: p.protein_g_per_kg,
  ownProtein: ![...PROTEINS, 1].includes(p.protein_g_per_kg),
  fatPct: p.fat_pct,
});

export const proteinOf = (d: Draft) => d.protein ?? (d.sport >= 3 ? 1.6 : 1.2);
const within = (n: number | null, min: number, max: number) => n !== null && n >= min && n <= max;
const yearOk = (d: Draft, today: string) => {
  const now = Number(today.slice(0, 4));
  return within(d.year, now - 101, now);
};

/** null while something the formula needs is missing. */
export function profileOf(d: Draft, today: string): Profile | null {
  if (!d.sex || !yearOk(d, today) || !within(d.height, 100, 250)) return null;
  if (d.knowsFat && d.bodyFat !== null && !within(d.bodyFat, 3, 70)) return null;
  return {
    sex_for_calc: d.sex,
    birth_year: d.year!,
    birth_month: d.month,
    height_cm: d.height!,
    body_fat_pct: d.knowsFat ? d.bodyFat : null,
    job: d.job ?? 'seated',
    active_leisure: d.leisure,
    sport_days: d.sport,
    pregnancy: d.sex === 'male' ? 'none' : d.pregnancy,
    goal: d.goal,
    rate_kg_per_week: d.goal === 'maintain' ? 0 : d.rate,
    goal_weight_kg: d.goal === 'maintain' ? null : d.goalWeight,
    protein_g_per_kg: proteinOf(d),
    fat_pct: d.fatPct,
    exercise_model: d.model,
  };
}
export const weightOk = (d: Draft) => within(d.weight, 25, 400);

/** What the answers come to. The goal is first checked against what is offered for this person. */
export function useCalc(d: Draft, hasTrend = false) {
  const today = useToday();
  const p = profileOf(d, today);
  const ready = p && (weightOk(d) || (hasTrend && d.weight === null)) ? JSON.stringify({ profile: p, weight_kg: d.weight }) : '';
  const settled = useDebounced(ready, 100);
  const calc = useQuery(ready && settled ? `calc:${settled}` : null, async () => {
    const a = JSON.parse(settled) as { profile: Profile; weight_kg: number | null };
    let c = await api.previewPlan(a);
    const offer = c.allowed.find((x) => x.goal === a.profile.goal);
    if (!offer || !offer.rates.includes(a.profile.rate_kg_per_week)) {
      const rates = offer?.rates ?? [0];
      a.profile = {
        ...a.profile,
        goal: offer ? a.profile.goal : 'maintain',
        goal_weight_kg: offer ? a.profile.goal_weight_kg : null,
        rate_kg_per_week: rates.reduce((x, r) => (Math.abs(r - a.profile.rate_kg_per_week) < Math.abs(x - a.profile.rate_kg_per_week) ? r : x), rates[0] ?? 0),
      };
      c = await api.previewPlan(a);
    }
    return { ...a, calc: c };
  });
  return ready ? calc.data : undefined;
}
export type Calced = NonNullable<ReturnType<typeof useCalc>>;

interface PartProps {
  d: Draft;
  set: (c: Partial<Draft>) => void;
  tried: boolean;
  calc: Calced | undefined;
}

export const Need = (props: { when: boolean }) =>
  props.when ? (
    <p class="error-text t-small need" aria-invalid="true" tabIndex={-1}>
      {t.error.field.required}
    </p>
  ) : null;

// ---- questions ----

export function AboutYou(props: PartProps & { noWeight?: boolean; trend?: number | null }) {
  const { d, set, tried } = props;
  const p = t.profile;
  const s = useSettings();
  const today = useToday();
  const required = (v: number | null) => tried && v === null && t.error.field.required;
  const underage = props.calc?.calc.warnings.find((w) => w.code === 'under_13');
  return (
    <>
      <div>
        <Segments
          label={p.sex}
          value={d.sex}
          options={(['female', 'male', 'midpoint'] as const).map((v) => ({ value: v, label: p[v] }))}
          onChange={(sex) => set({ sex, ...(sex === 'male' ? { pregnancy: 'none' as const } : {}) })}
        />
        <p class="hint below">{p.sexWhy}</p>
        <Need when={tried && !d.sex} />
      </div>
      <fieldset>
        <legend class="legend">{p.born}</legend>
        <div class="two born">
          <Select label={p.month} quietLabel value={d.month} options={monthNames().map((label, i) => ({ value: i + 1, label }))} onChange={(month) => set({ month })} />
          <NumberField
            label={p.year}
            quietLabel
            placeholder={p.year}
            decimals={0}
            value={d.year}
            onChange={(year) => set({ year })}
            error={required(d.year) || ((tried || (d.year ?? 0) > 999) && d.year !== null && !yearOk(d, today) && t.error.field.out_of_range)}
          />
        </div>
        {underage && <p class="error-text t-small need" aria-invalid="true" tabIndex={-1}>{warningText(underage)}</p>}
      </fieldset>
      <div class="unit-row">
        <HeightField label={p.height} value={d.height} onChange={(height) => set({ height })} min={100} max={250} error={required(d.height)} />
        <Select
          label={t.common.unit}
          value={s.height_unit}
          options={(['cm', 'ft'] as const).map((v) => ({ value: v, label: t.settings.heights[v] }))}
          onChange={(height_unit) => void updateSettings({ height_unit }).catch(fail)}
        />
      </div>
      {!props.noWeight && (
        <div class="unit-row">
          <WeightField
            label={props.trend ? p.optional(p.weight) : p.weight}
            hint={props.trend ? p.trendHint(weightText(props.trend)) : undefined}
            value={d.weight} onChange={(weight) => set({ weight })} min={25} max={400} error={!props.trend && required(d.weight)} />
          <Select
            label={t.common.unit}
            value={s.weight_unit}
            options={(['kg', 'lb', 'st'] as const).map((v) => ({ value: v, label: t.settings.weights[v] }))}
            onChange={(weight_unit) => void updateSettings({ weight_unit }).catch(fail)}
          />
        </div>
      )}
      <div>
        <Check checked={d.knowsFat} onChange={(knowsFat) => set({ knowsFat })} label={p.bodyFatToggle} />
        {d.knowsFat && <NumberField class="short" label={p.bodyFat} unit="%" decimals={1} value={d.bodyFat} onChange={(bodyFat) => set({ bodyFat })} min={3} max={70} />}
      </div>
      {d.sex !== 'male' && (
        <Segments
          label={p.pregnancy}
          value={d.pregnancy}
          options={(['none', 'pregnant', 'breastfeeding'] as const).map((v) => ({ value: v, label: p.pregnancyOptions[v] }))}
          onChange={(pregnancy) => set({ pregnancy })}
        />
      )}
    </>
  );
}

const JOBS: Job[] = ['immobile', 'seated', 'seated_moving', 'on_feet', 'physical'];
export function YourDays(props: PartProps) {
  const { d, set } = props;
  const p = t.profile;
  return (
    <>
      <div>
        <Choices label={p.job} value={d.job} options={JOBS.map((j) => ({ value: j, label: p.jobs[j][0], hint: p.jobs[j][1] }))} onChange={(job) => set({ job })} />
        <Need when={props.tried && !d.job} />
      </div>
      <Check checked={d.leisure} onChange={(leisure) => set({ leisure })} label={p.leisure} />
      <div>
        <Segments label={p.sport} value={d.sport} options={[0, 1, 2, 3, 4, 5, 6, 7].map((n) => ({ value: n, label: String(n) }))} onChange={(sport) => set({ sport })} />
        <p class="hint below">{p.sportHint}</p>
      </div>
      <Choices
        label={p.exercise}
        value={d.model}
        options={[
          { value: 'static', label: p.exerciseStatic[0], hint: p.exerciseStatic[1] },
          { value: 'low_pal', label: p.exerciseLow[0], hint: p.exerciseLow[1] },
        ]}
        onChange={(model) => set({ model })}
      />
    </>
  );
}

export function YourGoal(props: PartProps & { fat?: boolean; hideWeight?: boolean }) {
  const { d, set, calc } = props;
  const p = t.profile;
  const now = calc?.profile;
  const allowed = calc?.calc.allowed;
  const goal = now?.goal ?? d.goal;
  const rates = (goal === 'maintain' ? null : allowed?.find((a) => a.goal === goal)?.rates) ?? [];
  const each = useQuery(now && rates.length ? `rates:${JSON.stringify(calc)}` : null, () =>
    Promise.all(rates.map((rate_kg_per_week) => api.previewPlan({ profile: { ...now!, rate_kg_per_week }, weight_kg: calc!.weight_kg }))),
  ).data;
  const low = calc?.calc.warnings.find((w) => w.code === 'goal_weight_too_low');
  const hidden = usePlanHidden().calories;
  const reason = calc?.calc.no_deficit_reason;
  const least = (calc?.calc.age_years ?? 0) >= 65 ? 1 : 0.8;
  const values = [least, 1.2, 1.6];
  const protein = proteinOf(d);
  const from = calc?.calc;
  return (
    <>
      <div>
        <Segments
          label={p.goal}
          value={goal}
          options={(['lose', 'maintain', 'gain'] as const).filter((g) => !allowed || allowed.some((a) => a.goal === g)).map((g) => ({ value: g, label: p.goals[g] }))}
          onChange={(g) => set({ goal: g, rate: g === 'gain' ? 0.25 : 0.5 })}
        />
        {reason && <p class="hint below">{p.noDeficit[reason]}</p>}
      </div>
      {goal !== 'maintain' && rates.length > 0 && (
        <fieldset>
          <legend class="legend">{p.rate}</legend>
          <div class="segments lines">
            {rates.map((r, i) => (
              <label key={r}>
                <input type="radio" name="rate" checked={now?.rate_kg_per_week === r} onChange={() => set({ goal, rate: r })} />
                <span>
                  {weightDelta(r, 2)}
                  {!hidden && <small>{each?.[i] ? energyText(each[i].target_kcal) : '\u00a0'}</small>}
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      )}
      {goal !== 'maintain' && !props.hideWeight && (
        <WeightField class="short" label={p.optional(p.goalWeight)} value={d.goalWeight} onChange={(goalWeight) => set({ goalWeight })} min={25} max={400} error={low && warningText(low)} />
      )}
      <div>
        <Choices
          label={p.protein}
          value={d.ownProtein ? -1 : values.includes(protein) ? protein : values[0]}
          options={[
            ...values.map((v, i) => ({ value: v, label: p.proteins[i][0], hint: p.proteins[i][1], side: p.perKg(num(v, 2)) })),
            { value: -1, label: p.proteinOwn },
          ]}
          onChange={(v) => set(v === -1 ? { ownProtein: true, protein } : { ownProtein: false, protein: v })}
        />
        {d.ownProtein && (
          <NumberField class="short" label={p.proteinOwn} quietLabel unit={p.perKgUnit} value={d.protein} onChange={(v) => set({ protein: v })} min={0.5} max={3} />
        )}
        {from && from.protein_weight_source !== 'current' && !props.hideWeight && (
          <p class="hint below">{p.proteinWeight[from.protein_weight_source](weightText(from.protein_weight_kg))}</p>
        )}
      </div>
      {props.fat && <NumberField class="short" label={p.fat} unit={p.fatUnit} decimals={0} value={d.fatPct} onChange={(v) => v !== null && set({ fatPct: v })} min={15} max={50} />}
    </>
  );
}

// ---- answers ----

/** The split of a target as one woven strip, with grams and percent under each part. */
export function Split(props: { of: Pick<PlanCalc, 'protein_g' | 'carbs_g' | 'fat_g' | 'split_pct'>; height?: number }) {
  const h = usePlanHidden();
  const { split_pct: pct } = props.of;
  const parts = [
    ['protein', props.of.protein_g],
    ['carbs', props.of.carbs_g],
    ['fat', props.of.fat_g],
  ] as const;
  return (
    <div class="split-strip">
      <dl>
        {parts.map(([k, g]) => (
          <div key={k}>
            <dt>{k === 'carbs' ? t.macro.carbsHead : t.macro[k]}</dt>
            {!h.macros && (
              <dd>
                <b>{gramsTotal(g)}&nbsp;g</b> <span class="ink-3">{percent(pct[k])}</span>
              </dd>
            )}
          </div>
        ))}
      </dl>
    </div>
  );
}

/** Every step from resting energy to the target. */
export function Ledger(props: { calc: PlanCalc; profile: Profile; measuredOn?: string | null }) {
  const { calc: c, profile } = props;
  const l = t.plan.ledger;
  const h = usePlanHidden();
  const rate = weightDelta(profile.rate_kg_per_week, 2);
  const row = (label: string, figure: string, note?: ComponentChildren, strong = false) => (
    <tr class={strong ? 'sum' : undefined}>
      <th scope="row">{label}</th>
      <td class="num">{figure}</td>
      <td class="why">{note}</td>
    </tr>
  );
  if (h.calories) return null;
  const about = [
    !h.weight && weightText(c.weight_kg),
    heightText(profile.height_cm),
    l.years(c.age_years),
    c.resting_formula === 'mifflin' ? l.mifflin : l.cunningham,
  ];
  const label = h.weight ? t.profile.goals[profile.goal] : profile.goal === 'lose' ? l.minus(rate) : l.plus(rate);
  return (
    <>
      <table class="ledger">
        <tbody>
          {c.tdee_source === 'measured' ? (
            row(l.measured, energy(c.tdee_kcal), props.measuredOn && l.measuredNote(props.measuredOn))
          ) : (
            <>
              {row(l.resting, energy(c.resting_kcal), about.filter(Boolean).join(', '))}
              {c.pal !== null && row(l.activity, num(c.pal, 2), t.profile.jobs[profile.job][0])}
              {row(l.burn, energy(c.tdee_kcal))}
            </>
          )}
          {c.adjustment_kcal === 0 ? row(l.keep, energy(0)) : row(label, energy(Math.abs(c.adjustment_kcal)))}
          {row(l.target, energy(c.raw_target_kcal), l.savedAs(energyText(c.target_kcal)), true)}
        </tbody>
      </table>
      <p class="hint below">{t.plan.disclaimer}</p>
    </>
  );
}

/** Notes and refusals about a target. Questions are asked when it is saved. */
export function PlanNotes(props: { warnings: Warning[]; onTake?: (kcal: number) => void }) {
  const h = usePlanHidden();
  const list = props.warnings.filter((w) => w.severity !== 'confirm' && w.code !== 'under_13' && w.code !== 'goal_weight_too_low');
  if (!list.length || (h.calories && !list.some((w) => w.severity === 'block'))) return null;
  return (
    <div class="plan-notes">
      {list.map((w) => {
        const least = w.params.min_kcal ?? (w.code === 'below_800' ? 800 : undefined);
        return (
          <div key={w.code}>
            <p class={w.severity === 'block' ? 'error-text' : 'ink-2'} aria-invalid={w.severity === 'block' ? 'true' : undefined} tabIndex={-1}>
              {warningText(w)}
            </p>
            {least !== undefined && props.onTake && (
              <button type="button" class="text-btn" onClick={() => props.onTake!(Number(least))}>
                {t.floor.instead(energyText(Number(least)))}
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}

/** Saves something the engine may question or refuse: asks once about a low target, shows refusals. */
export function useSafeSave(sex: SexForCalc | null | undefined) {
  const [ask, setAsk] = useState<{ warnings: Warning[]; go: () => void } | null>(null);
  const [open, setOpen] = useState(false);
  const [refused, setRefused] = useState<Warning[]>([]);
  const save = async (run: (confirm: WarningCode[]) => Promise<unknown>, after: () => void | Promise<void>, confirm: WarningCode[] = []) => {
    try {
      await run(confirm);
      setRefused([]);
      changed();
      await after();
    } catch (e) {
      const err = asApiError(e);
      const warnings = err.details.warnings ?? [];
      if (err.code === 'needs_confirmation' && warnings.length) {
        setAsk({ warnings, go: () => void save(run, after, [...confirm, ...warnings.map((w) => w.code)]) });
        setOpen(true);
      } else if (err.code === 'blocked' && warnings.length) setRefused(warnings);
      else fail(e);
    }
  };
  const dialog = (
    <AskDialog open={open} title={t.floor.title} stay={t.floor.back} go={t.floor.use} onClose={() => setOpen(false)} onGo={() => ask?.go()}>
      {ask?.warnings.map((w) => (
        <p key={w.code}>
          {w.code === 'below_floor' ? t.floor.text(energyText(Number(w.params.kcal)), energyText(Number(w.params.floor_kcal)), sex === 'female' || sex === 'male' ? sex : 'midpoint') : warningText(w)}
        </p>
      ))}
    </AskDialog>
  );
  return { save, dialog, refused, clear: () => setRefused([]) };
}

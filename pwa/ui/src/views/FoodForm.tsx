// Entering a food the way its pack is printed. The engine checks the label while it is typed;
// problems stand next to the field they belong to.
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { api, type Food, type FoodDraft, type NutrientKey, type Warning, type WarningCode } from '../api';
import { AskDialog } from '../components/Dialogs';
import { Check, NumberField, Segments, Select, TextField, focusInvalid } from '../components/Fields';
import { Reveal, nutrientUnit, useHidden } from '../components/figures';
import { Icon } from '../components/Icon';
import { Sheet, SheetHead } from '../components/Sheet';
import { errorText } from '../components/States';
import { toast, toastError } from '../components/Toast';
import { asApiError, changed, useDebounced, useQuery, useSettings } from '../data';
import { energyText, grams, unitPrefs, weightText } from '../format';
import { t } from '../strings';
import type { FoodFormRequest } from '../ui';

const WORDS = { energy: energyText, weight: weightText, grams: (g: number) => `${grams(g)}\u00a0g` };
export const warningText = (w: Warning) => t.warning(w, WORDS);

export function FoodForm(props: { request: FoodFormRequest | null; onClose: () => void }) {
  const [dirty, setDirty] = useState(false);
  const [asking, setAsking] = useState(false);
  const { request, onClose } = props;
  useEffect(() => setDirty(false), [request]);
  const guard = () => {
    if (dirty) setAsking(true);
    return dirty;
  };
  return (
    <>
      <Sheet open={request !== null} onClose={onClose} guard={guard} kind="form" label={request?.draft.id == null ? t.foodForm.newTitle : t.foodForm.editTitle}>
        {request && <Form key={request.draft.id ?? 'new'} request={request} onDirty={() => setDirty(true)} onDone={onClose} onClose={() => guard() || onClose()} />}
      </Sheet>
      <Discard open={asking} onClose={() => setAsking(false)} onGo={onClose} />
    </>
  );
}
export const Discard = (props: { open: boolean; onClose: () => void; onGo: () => void }) => (
  <AskDialog {...props} title={t.foodForm.discardTitle} stay={t.foodForm.keepEditing} go={t.foodForm.discard} />
);

/** Which field a warning belongs to. The rest stand under the table. */
const FIELD: Partial<Record<WarningCode, NutrientKey>> = {
  kcal_missing: 'kcal',
  sugars_over_carbs: 'sugars_g',
  saturates_over_fat: 'saturated_g',
  fibre_over_total_carbs: 'fibre_g',
};
const ENERGY: WarningCode[] = ['energy_mismatch', 'energy_too_high', 'zero_kcal_label'];

const EU: NutrientKey[] = ['fat_g', 'saturated_g', 'carbs_g', 'sugars_g', 'fibre_g', 'protein_g', 'salt_g'];
const US: NutrientKey[] = ['fat_g', 'saturated_g', 'sodium_mg', 'carbs_g', 'fibre_g', 'sugars_g', 'protein_g'];
const SUB = new Set<NutrientKey>(['saturated_g', 'sugars_g']);

type Basis = '100g' | '100ml' | 'serving';

function Form(props: { request: FoodFormRequest; onDirty: () => void; onDone: () => void; onClose: () => void }) {
  const { request } = props;
  const f = t.foodForm;
  const region = useSettings().region;
  const hidden = useHidden();
  const form = useRef<HTMLFormElement>(null);
  const isNew = request.draft.id === null;
  const [d, setD] = useState<FoodDraft>(() => ({
    ...request.draft,
    carb_basis: isNew && request.draft.source === 'manual' && region === 'US' ? 'us' : request.draft.carb_basis,
  }));
  const [pendingBasis, setPendingBasis] = useState<Basis | null>(null);
  const [sure, setSure] = useState<WarningCode[]>([]);
  const [tried, setTried] = useState(false);
  const [errors, setErrors] = useState<Record<string, ComponentChildren>>({});
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false);

  const set = (change: Partial<FoodDraft>) => {
    props.onDirty();
    setErrors({});
    setD((x) => ({ ...x, ...change }));
  };
  const n = d.nutrients;
  const put = (key: NutrientKey, v: number | null) => {
    // Salt and sodium are one value: the one that was typed counts.
    const twin = key === 'salt_g' ? { sodium_mg: null } : key === 'sodium_mg' ? { salt_g: null } : {};
    if (key !== 'salt_g' && key !== 'sodium_mg') setSure([]);
    props.onDirty();
    setErrors({});
    setD((x) => ({ ...x, nutrients: { ...x.nutrients, ...twin, [key]: v } }));
  };

  const filled = Object.values(n).some((v) => v != null);
  const settled = useDebounced(JSON.stringify(d), 300);
  const check = useQuery(filled ? `check:${settled}` : null, () => api.checkFood(JSON.parse(settled) as FoodDraft)).data;
  const warnings = filled ? (check?.warnings ?? []) : [];
  const open = warnings.filter((w) => !sure.includes(w.code));
  const at = (key: NutrientKey) => {
    const w = open.find((x) => x.severity === 'block' && (FIELD[x.code] === key || (x.code === 'negative_value' && x.params.field === key) || (x.code === 'sodium_too_high' && (key === 'salt_g' || key === 'sodium_mg'))));
    return w && (w.code !== 'kcal_missing' || tried) ? warningText(w) : undefined;
  };
  const energyAsk = open.find((w) => ENERGY.includes(w.code));
  const duplicate = open.find((w) => w.code === 'possible_duplicate');
  const general = open.filter((w) => w.code === 'sum_over_100' || w.code === 'sum_slightly_over_100');
  const computed = check?.energy?.computed_kcal;

  const basis: Basis = d.basis === 'serving' ? 'serving' : d.measure === 'ml' ? '100ml' : '100g';
  const basisName = (v: Basis) => v === 'serving' ? f.perServing : v === '100ml' ? f.per100ml : f.per100g;
  const changeBasis = (v: Basis, factor = 1) => {
    const nutrients = Object.fromEntries(Object.entries(d.nutrients).map(([k, x]) => [k, x == null ? x : x * factor]));
    set({ ...(v === 'serving' ? { basis: 'serving' as const } : { basis: 'per100' as const, measure: v === '100ml' ? 'ml' as const : 'g' as const }), nutrients });
    setPendingBasis(null);
    setSure([]);
  };
  // Only convert a serving with a known size in the same dimension. Never assume g == ml.
  const scale = !pendingBasis || !d.serving_size ? null
    : basis !== 'serving' && pendingBasis === 'serving' ? d.serving_size / 100
    : basis === 'serving' && pendingBasis === (d.measure === 'ml' ? '100ml' : '100g') ? 100 / d.serving_size
    : null;
  const useKj = unitPrefs().energy_unit === 'kj';
  const order = region === 'US' ? US : EU;
  const word = (k: NutrientKey) => (d.carb_basis === 'us' && t.nutrientUS[k]) || t.nutrient[k];

  const save = async () => {
    if (pendingBasis) return;
    setTried(true);
    if (!d.name.trim()) setErrors({ 'food.name': t.error.field.required });
    if (!d.name.trim() || (n.kcal == null && n.kj == null) || open.some((w) => w.severity !== 'info')) {
      requestAnimationFrame(() => focusInvalid(form.current));
      return;
    }
    setBusy(true);
    try {
      const saved = await api.saveFood({ ...d, name: d.name.trim(), portions: d.portions.filter((p) => p.label.trim() && p.size > 0) }, sure);
      changed();
      toast(f.saved(saved.name));
      props.onDone();
      request.onSaved?.(saved);
    } catch (e) {
      const err = asApiError(e);
      if (err.code === 'validation') {
        setErrors(
          Object.fromEntries((err.details.fields ?? []).map((x) => [x.field, x.field === 'food.code' && x.code === 'invalid' ? t.error.codeCheck : t.error.field[x.code]])),
        );
        if (err.details.fields?.some((x) => /density|portions|polyols|alcohol/.test(x.field))) setMore(true);
      } else if (err.code === 'code_in_use') setErrors({ 'food.code': errorText(err) });
      else toastError(errorText(err));
      requestAnimationFrame(() => focusInvalid(form.current));
    } finally {
      setBusy(false);
    }
  };

  const num = (key: NutrientKey, opts: { sub?: boolean; error?: ComponentChildren } = {}) => (
    <NumberField
      key={key}
      class={opts.sub ? 'sub' : undefined}
      label={word(key)}
      unit={key === 'kcal' ? 'kcal' : key === 'kj' ? 'kJ' : nutrientUnit(key)}
      grouped={key === 'kcal' || key === 'kj' || key === 'sodium_mg'}
      decimals={key === 'kcal' ? 1 : undefined}
      value={n[key] ?? null}
      onChange={(v) => put(key, v)}
      placeholder={t.common.unknown}
      error={opts.error ?? at(key) ?? errors[`food.nutrients.${key}`]}
    />
  );

  return (
    <>
      <SheetHead title={isNew ? f.newTitle : f.editTitle} onClose={props.onClose} />
      <form
        ref={form}
        class="sheet-form"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <div class="sheet-body stack food-form">

          {request.note && <p class="ink-2">{request.note}</p>}
          {request.labelSource && (
            <p class="ink-2"><a href={request.labelSource} target="_blank" rel="noreferrer">{t.add.catalogSource}</a></p>
          )}
          <TextField label={f.name} value={d.name} onChange={(name) => set({ name })} autofocus={!d.name} error={errors['food.name']} />
          {duplicate && (
            <div class="ask-line" data-ask>
              <p>{warningText(duplicate)}</p>
              <span class="actions">
                <button
                  type="button"
                  class="text-btn"
                  onClick={() => {
                    void api.food(Number(duplicate.params.food_id)).then((food: Food) => {
                      props.onDone();
                      request.onSaved?.(food);
                    });
                  }}
                >
                  {f.openExisting(String(duplicate.params.name))}
                </button>
                <button type="button" class="text-btn" onClick={() => setSure([...sure, 'possible_duplicate'])}>
                  {f.keepAsIs}
                </button>
              </span>
            </div>
          )}
          <div class="two">
            <TextField label={t.profile.optional(f.brand)} value={d.brand ?? ''} onChange={(v) => set({ brand: v || null })} error={errors['food.brand']} />
            <TextField label={t.profile.optional(f.code)} value={d.code ?? ''} onChange={(v) => set({ code: v.trim() || null })} error={errors['food.code']} />
          </div>
          <Segments
            label={f.values}
            value={basis}
            options={[
              { value: '100g', label: f.per100g },
              { value: '100ml', label: f.per100ml },
              { value: 'serving', label: f.perServing },
            ]}
            onChange={(v: Basis) => { if (v === basis) setPendingBasis(null); else if (filled) setPendingBasis(v); else changeBasis(v); }}
          />
          {pendingBasis && <div class="ask-line" role="group" aria-label={f.values}>
            <p>{f.basisChange(basisName(basis), basisName(pendingBasis))}</p>
            <div class="actions">
              {scale !== null && <button class="btn" type="button" onClick={() => changeBasis(pendingBasis, scale)}>{f.convertLabel}</button>}
              <button class="text-btn" type="button" onClick={() => changeBasis(pendingBasis)}>{f.relabelValues}</button>
              <button class="text-btn" type="button" onClick={() => setPendingBasis(null)}>{t.common.cancel}</button>
            </div>
          </div>}
          <div class={d.basis === 'serving' ? 'serving-row with-unit' : 'serving-row'}>
            <NumberField
              label={t.profile.optional(f.servingSize)}
              unit={d.basis === 'serving' ? undefined : d.measure}
              value={d.serving_size}
              onChange={(serving_size) => set({ serving_size })}
              error={errors['food.serving_size']}
            />
            {d.basis === 'serving' && (
              <Select
                label={t.common.unit}
                value={d.measure}
                options={[
                  { value: 'g', label: 'g' },
                  { value: 'ml', label: 'ml' },
                ]}
                onChange={(measure) => set({ measure })}
              />
            )}
            <TextField
              label={t.profile.optional(f.servingName)}
              value={d.serving_label ?? ''}
              onChange={(v) => set({ serving_label: v || null })}
              placeholder={f.servingNamePlaceholder}
              maxLength={40}
            />
          </div>

          <Reveal when={!isNew && (hidden.calories || hidden.macros)}>
            <fieldset class="label-rows">
              <legend class="t-head">{f.label} · {basisName(basis)}{d.basis === 'serving' && d.serving_size ? ` (${d.serving_size} ${d.measure})` : ''}</legend>
              {useKj && num('kj')}
              {num('kcal', { error: tried && n.kcal == null && n.kj == null ? warningText({ code: 'kcal_missing', severity: 'block', params: {} }) : undefined })}
              {energyAsk ? (
                <div class="ask-line" data-ask>
                  <p>{warningText(energyAsk)}</p>
                  <span class="actions">
                    {computed !== undefined && energyAsk.code !== 'energy_too_high' && (
                      <button type="button" class="text-btn" onClick={() => set({ nutrients: { ...n, kcal: Math.round(computed), kj: null } })}>
                        {f.use(energyText(computed))}
                      </button>
                    )}
                    <button type="button" class="text-btn" onClick={() => setSure([...sure, energyAsk.code])}>
                      {n.kcal != null ? f.keep(energyText(n.kcal)) : f.keepAsIs}
                    </button>
                  </span>
                </div>
              ) : (
                computed !== undefined && <p class="hint adds-up">{f.addsUp(energyText(computed))}</p>
              )}
              {order.map((k) => num(k, { sub: SUB.has(k) || (d.carb_basis === 'us' && k === 'fibre_g') }))}
              {general.map((w) => (
                <div class={w.severity === 'block' ? 'ask-line bad' : 'ask-line'} data-ask={w.severity === 'confirm' ? '' : undefined} key={w.code}>
                  <p aria-invalid={w.severity === 'block' ? 'true' : undefined} tabIndex={-1}>
                    {warningText(w)}
                  </p>
                  {w.severity === 'confirm' && (
                    <button type="button" class="text-btn" onClick={() => setSure([...sure, w.code])}>
                      {f.keepAsIs}
                    </button>
                  )}
                </div>
              ))}
            </fieldset>

            <div>
              <button type="button" class="more-toggle" aria-expanded={more} onClick={() => setMore(!more)}>
                <Icon name={more ? 'chevron.up' : 'chevron.down'} size={14} />
                {f.more}
              </button>
              {more && (
                <div class="stack more-fields">
                  <fieldset class="label-rows">
                    {!useKj && num('kj')}
                    {num('polyols_g', { sub: true })}
                    {num('alcohol_g')}
                  </fieldset>
                  <Segments
                    label={f.prep}
                    value={d.prep ?? 'none'}
                    options={[
                      { value: 'none', label: f.prepNone },
                      { value: 'raw', label: f.raw },
                      { value: 'cooked', label: f.cooked },
                    ]}
                    onChange={(v) => set({ prep: v === 'none' ? null : v })}
                  />
                  <Segments
                    label={f.carbBasis}
                    value={d.carb_basis}
                    options={[
                      { value: 'eu', label: f.carbEu },
                      { value: 'us', label: f.carbUs },
                    ]}
                    onChange={(carb_basis) => set({ carb_basis })}
                  />
                  <NumberField
                    label={f.density}
                    hint={f.densityHint}
                    unit="g/ml"
                    value={d.density_g_per_ml}
                    onChange={(density_g_per_ml) => set({ density_g_per_ml })}
                    error={errors['food.density_g_per_ml']}
                  />
                  <Portions d={d} set={set} />
                </div>
              )}
            </div>
          </Reveal>
          <Check checked={d.verified} onChange={(verified) => set({ verified })} label={f.verified} />
        </div>
        <footer class="sheet-foot">
          <button type="submit" class="btn primary wide" disabled={busy || pendingBasis !== null}>
            {t.common.save}
          </button>
        </footer>
      </form>
    </>
  );
}

function Portions(props: { d: FoodDraft; set: (c: Partial<FoodDraft>) => void }) {
  const { d, set } = props;
  const f = t.foodForm;
  const change = (i: number, c: { label?: string; size?: number }) => set({ portions: d.portions.map((p, n) => (n === i ? { ...p, ...c } : p)) });
  return (
    <fieldset>
      <legend class="legend">{f.portions}</legend>
      <div class="stack-s">
        {d.portions.map((p, i) => (
          <div class="portion-row" key={p.id}>
            <TextField label={f.portionName} quietLabel={i > 0} value={p.label} onChange={(label) => change(i, { label })} maxLength={40} />
            <NumberField label={f.portionSize} quietLabel={i > 0} unit={d.measure} value={p.size || null} onChange={(v) => change(i, { size: v ?? 0 })} />
            <button
              type="button"
              class="ib"
              aria-label={t.common.removeNamed(p.label || f.portionName)}
              onClick={() => set({ portions: d.portions.filter((_, n) => n !== i) })}
            >
              <Icon name="xmark" size={14} />
            </button>
          </div>
        ))}
        <button
          type="button"
          class="add-link"
          onClick={() => set({ portions: [...d.portions, { id: Math.min(0, ...d.portions.map((p) => p.id)) - 1, label: '', size: 0 }] })}
        >
          <Icon name="plus" size={14} />
          {f.addPortion}
        </button>
      </div>
    </fieldset>
  );
}

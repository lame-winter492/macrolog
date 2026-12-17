import { useEffect, useState } from 'preact/hooks';
import { applyMotion, motionPref, type MotionPref } from '../anim';
import { api, type Info, type Macros } from '../api';
import { glassPref, glassSupported, setGlassPref, type GlassPref } from '../glass';
import { errorText, kcal } from '../util';

const KCAL_PER_G = { protein: 4, carbs: 4, fat: 9 } as const;

export function Goals(props: { info: Info | null }) {
  const [form, setForm] = useState<Record<keyof Macros, string> | null>(null);
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    api.getGoals().then(
      (g) => setForm({ kcal: String(g.kcal), protein: String(g.protein), carbs: String(g.carbs), fat: String(g.fat) }),
      (e) => setError(errorText(e)),
    );
  }, []);

  if (!form) return error ? <p class="error">{error}</p> : null;

  const n = (k: keyof Macros) => parseFloat(form[k].replace(',', '.'));
  const parts = (['protein', 'carbs', 'fat'] as const).map((k) => ({ k, kcal: (n(k) || 0) * KCAL_PER_G[k] }));
  const fromMacros = parts.reduce((s, p) => s + p.kcal, 0);
  const set = (k: keyof Macros, v: string) => {
    setForm({ ...form, [k]: v });
    setMsg('');
  };

  const save = async (e: Event) => {
    e.preventDefault();
    setError('');
    const goals = { kcal: n('kcal'), protein: n('protein'), carbs: n('carbs'), fat: n('fat') };
    if (Object.values(goals).some((v) => !Number.isFinite(v) || v < 0)) return setError('Every goal needs a number of 0 or more.');
    try {
      await api.setGoals(goals);
      setMsg('Saved');
    } catch (err) {
      setError(errorText(err));
    }
  };

  const fields: { k: keyof Macros; label: string; unit: string; cls: string }[] = [
    { k: 'kcal', label: 'Calories', unit: 'kcal', cls: 'cal' },
    { k: 'protein', label: 'Protein', unit: 'g', cls: 'protein' },
    { k: 'carbs', label: 'Carbs', unit: 'g', cls: 'carbs' },
    { k: 'fat', label: 'Fat', unit: 'g', cls: 'fat' },
  ];

  return (
    <div class="goals">
      <div class="page-head">
        <div>
          <p class="eyebrow">Every day</p>
          <h1>Goals</h1>
        </div>
      </div>
      <form onSubmit={save}>
        <div class="goal-grid">
          {fields.map((f) => (
            <label class={`tile goal-tile ${f.cls}`}>
              <span class="goal-label">
                <span class={`dot ${f.cls}`} />
                {f.label}
              </span>
              <span class="goal-input">
                <input inputMode="decimal" value={form[f.k]} style={{ width: `${Math.max(form[f.k].length, 1) + 0.6}ch` }} onInput={(e) => set(f.k, e.currentTarget.value)} aria-label={`${f.label} goal`} />
                <span>{f.unit}</span>
              </span>
            </label>
          ))}
        </div>

        <section class="tile split-tile">
          <header class="tile-head">
            <div class="grow">
              <h3>Energy split</h3>
              <p class="sub">
                Your macro goals add up to {kcal(fromMacros)} kcal
                {Math.abs(fromMacros - (n('kcal') || 0)) > 20 && (
                  <>
                    {' · '}
                    <button type="button" class="link" onClick={() => set('kcal', String(Math.round(fromMacros)))}>
                      use as calorie goal
                    </button>
                  </>
                )}
              </p>
            </div>
          </header>
          <div class="split-bar">
            {fromMacros > 0 && parts.map((p) => <i class={p.k} style={{ flexGrow: p.kcal }} />)}
          </div>
          <div class="split-legend">
            {parts.map((p) => (
              <span>
                <span class={`dot ${p.k}`}>{p.k[0].toUpperCase() + p.k.slice(1)}</span>
                <b>{fromMacros > 0 ? Math.round((p.kcal / fromMacros) * 100) : 0}%</b>
              </span>
            ))}
          </div>
        </section>

        {error && <p class="error">{error}</p>}
        <div class="row end save-row">
          <span class="ok">{msg}</span>
          <button class="pill light" type="submit">
            Save goals
          </button>
        </div>
      </form>
      <section class="tile settings-tile">
        <header class="tile-head">
          <div class="grow">
            <h3>Animations</h3>
            <p class="sub">“Follow system” turns them off when Windows animation effects are off.</p>
          </div>
          <MotionSwitch />
        </header>
        <header class="tile-head">
          <div class="grow">
            <h3>Liquid Glass</h3>
            <p class="sub">
              {glassSupported()
                ? 'Glass tab bar and summary, drawn on the GPU with liquid-rust'
                : 'Needs WebGPU with HTML-in-Canvas (Chromium 159 or newer, or the desktop app)'}
            </p>
          </div>
          {glassSupported() && <GlassSwitch />}
        </header>
      </section>
      {props.info && (
        <p class="hint data-path">
          {props.info.db_path ? (
            <>
              Data is stored on this computer in <code>{props.info.db_path}</code>. The desktop app and the browser version share it.
            </>
          ) : (
            'Data is stored in this browser only. Clearing the site data for this page deletes it.'
          )}{' '}
          Version {props.info.version}.
        </p>
      )}
    </div>
  );
}

function GlassSwitch() {
  const pref = glassPref();
  const set = (p: GlassPref) => {
    if (p === pref) return;
    setGlassPref(p);
    location.reload();
  };
  return (
    <div class="segmented compact">
      <button type="button" class={pref === 'on' ? 'on' : ''} onClick={() => set('on')}>
        On
      </button>
      <button type="button" class={pref === 'off' ? 'on' : ''} onClick={() => set('off')}>
        Off
      </button>
    </div>
  );
}

function MotionSwitch() {
  const [pref, setPref] = useState<MotionPref>(motionPref());
  const opts: { v: MotionPref; label: string }[] = [
    { v: 'on', label: 'On' },
    { v: 'system', label: 'Follow system' },
    { v: 'off', label: 'Off' },
  ];
  return (
    <div class="segmented compact">
      {opts.map((o) => (
        <button
          type="button"
          class={pref === o.v ? 'on' : ''}
          onClick={() => {
            applyMotion(o.v);
            setPref(o.v);
          }}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

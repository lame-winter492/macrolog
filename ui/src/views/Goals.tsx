import { useEffect, useState } from 'preact/hooks';
import { api, type Info, type Macros } from '../api';
import { errorText, kcal } from '../util';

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
  const fromMacros = (n('protein') || 0) * 4 + (n('carbs') || 0) * 4 + (n('fat') || 0) * 9;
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
      setMsg('Goals saved.');
    } catch (err) {
      setError(errorText(err));
    }
  };

  const fields: { k: keyof Macros; label: string; unit: string; cls?: string }[] = [
    { k: 'kcal', label: 'Calories', unit: 'kcal' },
    { k: 'protein', label: 'Protein', unit: 'g', cls: 'protein' },
    { k: 'carbs', label: 'Carbs', unit: 'g', cls: 'carbs' },
    { k: 'fat', label: 'Fat', unit: 'g', cls: 'fat' },
  ];

  return (
    <div class="goals">
      <div class="page-head">
        <h1>Daily goals</h1>
      </div>
      <form class="card goals-form" onSubmit={save}>
        {fields.map((f) => (
          <label class="field">
            <span class={f.cls ? `dot ${f.cls}` : ''}>{f.label}</span>
            <div class="with-unit">
              <input inputMode="decimal" value={form[f.k]} onInput={(e) => set(f.k, e.currentTarget.value)} />
              <span>{f.unit}</span>
            </div>
          </label>
        ))}
        <p class="hint">
          Your macro goals add up to {kcal(fromMacros)} kcal
          {Math.abs(fromMacros - (n('kcal') || 0)) > 20 && (
            <>
              {' '}
              ·{' '}
              <button type="button" class="link" onClick={() => set('kcal', String(Math.round(fromMacros)))}>
                Use as calorie goal
              </button>
            </>
          )}
        </p>
        {error && <p class="error">{error}</p>}
        <div class="row between">
          <span class="ok">{msg}</span>
          <button class="btn primary" type="submit">
            Save goals
          </button>
        </div>
      </form>
      {props.info && (
        <p class="hint data-path">
          Data is stored on this computer in <code>{props.info.db_path}</code>. The desktop app and the browser version
          share it. Version {props.info.version}.
        </p>
      )}
    </div>
  );
}

import { useState } from 'preact/hooks';
import { api, type Basis, type Food } from '../api';
import { errorText, kcal as fmtKcal } from '../util';
import { Scanner } from './Scanner';

const str = (n: number | null | undefined) => (n == null || Number.isNaN(n) ? '' : String(n));
const num = (s: string) => {
  const v = parseFloat(s.replace(',', '.'));
  return Number.isFinite(v) ? v : NaN;
};

/** Create or edit one of your own foods. */
export function FoodForm(props: {
  initial: Partial<Food>;
  note?: string;
  onSaved: (f: Food) => void;
  onCancel: () => void;
  saveLabel?: string;
}) {
  const i = props.initial;
  const [name, setName] = useState(i.name ?? '');
  const [brand, setBrand] = useState(i.brand ?? '');
  const [barcode, setBarcode] = useState(i.barcode ?? '');
  const [basis, setBasis] = useState<Basis>(i.basis ?? 'per100g');
  const [servingG, setServingG] = useState(str(i.serving_g));
  const [servingLabel, setServingLabel] = useState(i.serving_label ?? '');
  const [kcal, setKcal] = useState(str(i.kcal));
  const [protein, setProtein] = useState(str(i.protein));
  const [carbs, setCarbs] = useState(str(i.carbs));
  const [fat, setFat] = useState(str(i.fat));
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const p = num(protein) || 0, c = num(carbs) || 0, f = num(fat) || 0;
  const fromMacros = p * 4 + c * 4 + f * 9;

  if (scanning) {
    return (
      <Scanner
        onCode={(code) => {
          setBarcode(code);
          setScanning(false);
        }}
        onCancel={() => setScanning(false)}
      />
    );
  }

  const save = async (e: Event) => {
    e.preventDefault();
    setError('');
    const values = { kcal: num(kcal), protein: num(protein || '0'), carbs: num(carbs || '0'), fat: num(fat || '0') };
    if (!name.trim()) return setError('Give the food a name.');
    if (Number.isNaN(values.kcal)) return setError('Enter the calories.');
    if (Object.values(values).some((v) => Number.isNaN(v) || v < 0)) return setError('Numbers must be 0 or more.');
    const sg = servingG.trim() ? num(servingG) : null;
    if (sg != null && !(sg > 0)) return setError('Serving size must be more than 0 g, or left empty.');
    setBusy(true);
    try {
      const saved = await api.saveFood({
        id: i.id ?? null,
        name,
        brand: brand || null,
        barcode: barcode || null,
        basis,
        serving_g: sg,
        serving_label: servingLabel || null,
        source: i.source ?? 'manual',
        ...values,
      });
      props.onSaved(saved);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form class="food-form" onSubmit={save}>
      {props.note && <p class="note">{props.note}</p>}
      <div class="grid2">
        <label class="field span2">
          <span>Name</span>
          <input value={name} onInput={(e) => setName(e.currentTarget.value)} placeholder="e.g. Greek yogurt" autoFocus />
        </label>
        <label class="field">
          <span>Brand <em>optional</em></span>
          <input value={brand} onInput={(e) => setBrand(e.currentTarget.value)} />
        </label>
        <label class="field">
          <span>Barcode or QR code <em>optional</em></span>
          <div class="row tight">
            <input class="grow" value={barcode} onInput={(e) => setBarcode(e.currentTarget.value)} />
            <button type="button" class="pill ghost" onClick={() => setScanning(true)}>
              Scan
            </button>
          </div>
        </label>
      </div>

      <fieldset class="segmented" aria-label="Nutrition values are">
        <legend>Nutrition values are</legend>
        <label class={basis === 'per100g' ? 'on' : ''}>
          <input type="radio" name="basis" checked={basis === 'per100g'} onChange={() => setBasis('per100g')} />
          Per 100 g
        </label>
        <label class={basis === 'serving' ? 'on' : ''}>
          <input type="radio" name="basis" checked={basis === 'serving'} onChange={() => setBasis('serving')} />
          Per serving
        </label>
      </fieldset>

      <div class="grid2">
        <label class="field">
          <span>Serving size (g) <em>{basis === 'serving' ? 'lets you log grams too' : 'optional'}</em></span>
          <input inputMode="decimal" value={servingG} onInput={(e) => setServingG(e.currentTarget.value)} placeholder="e.g. 150" />
        </label>
        <label class="field">
          <span>Serving name <em>optional</em></span>
          <input value={servingLabel} onInput={(e) => setServingLabel(e.currentTarget.value)} placeholder="e.g. 1 pot" />
        </label>
      </div>

      <div class="grid4">
        <label class="field">
          <span>Calories (kcal)</span>
          <input inputMode="decimal" value={kcal} onInput={(e) => setKcal(e.currentTarget.value)} />
        </label>
        <label class="field">
          <span class="dot protein">Protein (g)</span>
          <input inputMode="decimal" value={protein} onInput={(e) => setProtein(e.currentTarget.value)} />
        </label>
        <label class="field">
          <span class="dot carbs">Carbs (g)</span>
          <input inputMode="decimal" value={carbs} onInput={(e) => setCarbs(e.currentTarget.value)} />
        </label>
        <label class="field">
          <span class="dot fat">Fat (g)</span>
          <input inputMode="decimal" value={fat} onInput={(e) => setFat(e.currentTarget.value)} />
        </label>
      </div>
      {fromMacros > 0 && Math.abs(fromMacros - (num(kcal) || 0)) > 5 && (
        <p class="hint">
          Macros add up to about {fmtKcal(fromMacros)} kcal.{' '}
          <button type="button" class="link" onClick={() => setKcal(String(Math.round(fromMacros)))}>
            Use that
          </button>
        </p>
      )}

      {error && <p class="error">{error}</p>}
      <div class="row end">
        <button type="button" class="pill ghost" onClick={props.onCancel}>
          Cancel
        </button>
        <button type="submit" class="pill light" disabled={busy}>
          {props.saveLabel ?? 'Save food'}
        </button>
      </div>
    </form>
  );
}

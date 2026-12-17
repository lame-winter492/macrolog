import { useEffect, useMemo, useState } from 'preact/hooks';
import { api, type Food } from '../api';
import { resolveCode } from '../components/codes';
import { FoodForm } from '../components/FoodForm';
import { Modal } from '../components/Modal';
import { Scanner } from '../components/Scanner';
import { basisLabel, errorText, grams, kcal } from '../util';

type Editing = { initial: Partial<Food>; note?: string } | null;

export function Foods() {
  const [foods, setFoods] = useState<Food[] | null>(null);
  const [q, setQ] = useState('');
  const [editing, setEditing] = useState<Editing>(null);
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState('');

  const load = () => api.listFoods().then(setFoods, (e) => setError(errorText(e)));
  useEffect(() => {
    load();
  }, []);

  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    const list = [...(foods ?? [])].sort((a, b) => a.name.localeCompare(b.name));
    return t ? list.filter((f) => `${f.name} ${f.brand ?? ''} ${f.barcode ?? ''}`.toLowerCase().includes(t)) : list;
  }, [foods, q]);

  const onCode = async (code: string) => {
    setScanning(false);
    try {
      const r = await resolveCode(code);
      setEditing(
        r.kind === 'local'
          ? { initial: r.food, note: 'You already have this food. Edit it below if needed.' }
          : { initial: r.food, note: r.note },
      );
    } catch (e) {
      setEditing({ initial: { barcode: code }, note: errorText(e) });
    }
  };

  const remove = async (f: Food) => {
    if (!confirm(`Delete “${f.name}” from your foods? Days you already logged keep their numbers.`)) return;
    try {
      await api.deleteFood(f.id!);
      setEditing(null);
      load();
    } catch (e) {
      setError(errorText(e));
    }
  };

  return (
    <div class="foods">
      <div class="page-head">
        <h1>My foods</h1>
        <div class="row">
          <button class="btn" onClick={() => setScanning(true)}>
            Scan code
          </button>
          <button class="btn primary" onClick={() => setEditing({ initial: {} })}>
            + New food
          </button>
        </div>
      </div>
      <input type="search" class="search" placeholder="Search by name, brand or code" value={q} onInput={(e) => setQ(e.currentTarget.value)} />
      {error && <p class="error">{error}</p>}

      {foods && foods.length === 0 && (
        <div class="card empty">
          <p>No foods yet. Add the things you eat often, with calories and macros from the label, or scan a barcode to fill them in.</p>
        </div>
      )}
      {shown.length > 0 && (
        <div class="card table-card">
          <table class="table">
            <thead>
              <tr>
                <th>Food</th>
                <th class="num">kcal</th>
                <th class="num protein-text">P</th>
                <th class="num carbs-text">C</th>
                <th class="num fat-text">F</th>
                <th>Per</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((f) => (
                <tr class="clickable" onClick={() => setEditing({ initial: f })}>
                  <td>
                    <span class="food-name">{f.name}</span>
                    {f.brand && <small class="muted"> · {f.brand}</small>}
                    {f.barcode && <small class="code">{f.barcode}</small>}
                  </td>
                  <td class="num">{kcal(f.kcal)}</td>
                  <td class="num">{grams(f.protein)}</td>
                  <td class="num">{grams(f.carbs)}</td>
                  <td class="num">{grams(f.fat)}</td>
                  <td class="muted">{basisLabel(f).replace(/^per /, '')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {scanning && (
        <Modal title="Scan a code" onClose={() => setScanning(false)}>
          <Scanner onCode={onCode} onCancel={() => setScanning(false)} />
        </Modal>
      )}
      {editing && (
        <Modal title={editing.initial.id ? 'Edit food' : 'New food'} onClose={() => setEditing(null)} wide>
          <FoodForm
            initial={editing.initial}
            note={editing.note}
            onSaved={() => {
              setEditing(null);
              load();
            }}
            onCancel={() => setEditing(null)}
          />
          {editing.initial.id && (
            <div class="row start">
              <button class="btn danger ghost" onClick={() => remove(editing.initial as Food)}>
                Delete food
              </button>
            </div>
          )}
        </Modal>
      )}
    </div>
  );
}

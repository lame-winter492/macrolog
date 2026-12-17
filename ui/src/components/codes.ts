import { api, type Food } from '../api';

export type Resolved =
  | { kind: 'local'; food: Food }
  | { kind: 'remote'; food: Food; note: string }
  | { kind: 'new'; food: Partial<Food>; note: string };

/** What to do with a scanned code: use your own food, prefill from Open Food Facts, or start a new one. */
export async function resolveCode(code: string): Promise<Resolved> {
  const r = await api.lookupCode(code);
  if (r.local) return { kind: 'local', food: r.local };
  if (r.remote)
    return {
      kind: 'remote',
      food: r.remote,
      note: 'Found in Open Food Facts. Check the values against the label, then save it to your foods.',
    };
  return {
    kind: 'new',
    food: { barcode: code },
    note: r.error
      ? `Couldn’t look the code up online (${r.error}). Enter the food yourself; the code is saved with it.`
      : `No food with code ${code} yet. Enter it once and future scans will find it.`,
  };
}

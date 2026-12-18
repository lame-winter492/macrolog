// Changes to the diary, each with its message and its way back.
import { api, type ApiError, type DiaryDate, type Entry, type LogItem, type SavedMeal } from './api';
import { errorText } from './components/States';
import { toast, toastError } from './components/Toast';
import { asApiError, changed, todayStore } from './data';
import { dayRef } from './dates';
import { entryName, t } from './strings';

export const fail = (e: unknown): ApiError => {
  const err = asApiError(e);
  toastError(errorText(err));
  return err;
};
/** Runs a change, then refreshes. A failure becomes a message and resolves to undefined. */
export async function act<T>(run: () => Promise<T>): Promise<T | undefined> {
  try {
    const r = await run();
    changed();
    return r;
  } catch (e) {
    fail(e);
    return undefined;
  }
}
/** The same for calls that answer with nothing. */
export const done = (run: () => Promise<unknown>) => act(async () => (await run(), true));

const undoAdd = (entries: Entry[]) => () => done(() => api.deleteEntries(entries.map((e) => e.id)));
const addedText = (entries: Entry[]) =>
  entries.length === 1 ? t.today.added(entryName(entries[0])) : t.today.addedMany(entries.length);

/** Throws, so the form that asked can show the problem where it belongs. */
export async function log(a: { date: DiaryDate; meal_id: number; items: LogItem[] }): Promise<Entry[]> {
  const entries = await api.logEntries(a);
  changed();
  toast(addedText(entries), undoAdd(entries));
  return entries;
}
export async function logSavedMeal(m: SavedMeal, date: DiaryDate, meal_id: number) {
  const entries = await act(() => api.logMeal({ id: m.id, date, meal_id }));
  if (entries) toast(t.today.added(m.name), undoAdd(entries));
  return entries;
}
export async function copyEntries(ids: number[], to: DiaryDate, meal_id: number | null) {
  const entries = await act(() => api.copyEntries({ entry_ids: ids, to_date: to, to_meal_id: meal_id }));
  if (entries) toast(t.today.copied(entries.length, dayRef(to, todayStore.get())), undoAdd(entries));
  return entries;
}
export async function deleteEntry(e: Entry) {
  const ok = await done(() => api.deleteEntries([e.id]));
  if (ok) toast(t.today.deleted(entryName(e)), () => done(() => api.restoreEntries([e.id])));
  return ok;
}
export async function moveEntry(e: Entry, meal_id: number) {
  const r = await act(() => api.updateEntry({ id: e.id, meal_id }));
  if (r) toast(t.today.changed(entryName(e)), () => act(() => api.updateEntry({ id: e.id, meal_id: e.meal_id })));
}

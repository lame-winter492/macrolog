// Reading and changing data. One signal says "something changed"; every query on screen then
// asks again. That is enough for one person's diary and keeps the views simple.
import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import { api, ApiError, type DiaryDate, type Info, type Settings } from './api';
import { setUnits } from './format';
import { store } from './store';

const version = store(0);
const cache = new Map<string, unknown>();

export function changed() {
  cache.clear();
  version.set(version.get() + 1);
}

export interface Query<T> {
  /** The last answer. While the key changes this is still the old one; `key` says whose it is. */
  data: T | undefined;
  key: string | null;
  error: ApiError | null;
  /** True after 400 ms without an answer, so quick answers never flash a loading text. */
  slow: boolean;
  retry: () => void;
}

/** `key` null means: nothing to ask. Answers that arrive late for an older key are dropped. */
export function useQuery<T>(key: string | null, run: () => Promise<T>): Query<T> {
  const v = version.use();
  const [state, setState] = useState<{ key: string | null; data?: T; error: ApiError | null }>(() => ({
    key,
    data: key === null ? undefined : (cache.get(key) as T | undefined),
    error: null,
  }));
  const [slow, setSlow] = useState(false);
  const [again, setAgain] = useState(0);
  const runRef = useRef(run);
  runRef.current = run;

  useEffect(() => {
    if (key === null) return;
    let live = true;
    const hit = cache.get(key) as T | undefined;
    if (hit !== undefined) setState({ key, data: hit, error: null });
    const timer = setTimeout(() => live && setSlow(true), 400);
    runRef.current().then(
      (data) => {
        if (!live) return;
        clearTimeout(timer);
        setSlow(false);
        cache.set(key, data);
        setState({ key, data, error: null });
      },
      (e: unknown) => {
        if (!live) return;
        clearTimeout(timer);
        setSlow(false);
        setState((s) => ({ key, data: s.key === key ? s.data : undefined, error: asApiError(e) }));
      },
    );
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [key, v, again]);

  const retry = useCallback(() => setAgain((n) => n + 1), []);
  // A cached answer for a new key is used in the very same frame.
  const hit = key !== null && state.key !== key ? (cache.get(key) as T | undefined) : undefined;
  if (hit !== undefined) return { data: hit, key, error: null, slow: false, retry };
  return { data: state.data, key: state.key, error: state.key === key ? state.error : null, slow, retry };
}

export const asApiError = (e: unknown): ApiError =>
  e instanceof ApiError
    ? e
    : new ApiError({ code: 'bad_request', message: e instanceof Error ? e.message : String(e), details: {} });

/** A value that follows `value` once it has been still for `ms`. */
export function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    if (Object.is(v, value)) return;
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

// ---- things every screen needs ----

const settingsStore = store<Settings | null>(null);
export const infoStore = store<Info | null>(null);
export const todayStore = store<DiaryDate>('1970-01-01');

/** Only used below the start-up gate, where settings are always loaded. */
export const useSettings = (): Settings => settingsStore.use()!;
export const getSettings = () => settingsStore.get()!;
export const useToday = () => todayStore.use();

export function putSettings(s: Settings) {
  setUnits(s);
  settingsStore.set(s);
}
export async function loadBasics() {
  const [info, settings, today] = await Promise.all([api.info(), api.getSettings(), api.today()]);
  putSettings(settings);
  todayStore.set(today);
  infoStore.set(info);
}
/** Shows the change at once and takes it back if it can't be saved. */
export async function updateSettings(changes: Partial<Omit<Settings, 'consent_at'>>) {
  const before = getSettings();
  putSettings({ ...before, ...changes });
  try {
    putSettings(await api.setSettings(changes));
    todayStore.set(await api.today());
    changed();
  } catch (e) {
    putSettings(before);
    throw e;
  }
}
/** The day can roll over while the app is open. */
export function watchToday() {
  const check = () => {
    if (document.visibilityState !== 'visible') return;
    api.today().then((d) => {
      if (d !== todayStore.get()) {
        todayStore.set(d);
        changed();
      }
    }, () => {});
  };
  document.addEventListener('visibilitychange', check);
  setInterval(check, 60_000);
}

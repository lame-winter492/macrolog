/*
 * The browser build (GitHub Pages): the same engine as on the desktop, as wasm (crates/wasm),
 * with the records in this browser's IndexedDB. No rules live here, only moving data.
 *
 * Every call holds the lock 'macrolog', so tabs take turns. `meta.rev` counts the writes: when
 * another tab has written, the engine starts again with the records of now.
 */
import type { ErrorBody, ErrorCode, Transport } from './api';
import { mobileWindow, nativeMobile, nativeRequest } from './native-mobile';

const DB = 'macrolog';
const DB_VERSION = 2;
const SCHEMA = 3;
/** The tables of crates/domain/src/store.rs. A test there compares the names. */
const TABLES = [
  'food', 'recipe', 'entry', 'meal_slot', 'saved_meal', 'target', 'checkin', 'weight',
  'measurement', 'exercise', 'water', 'day_mark', 'off_cache',
];
/** The only store of version 1: everything under 'state'. */
const OLD = 'kv';

interface Changes {
  cleared: boolean;
  rows: Record<string, { id: number }[]>;
  settings: { key: string }[];
}
interface Answer {
  ok?: unknown;
  error?: ErrorBody;
  fetch?: { url: string; resume: unknown };
  changes?: Changes;
}
interface Engine {
  /** The state of the database it has in memory. */
  rev: number;
  hasFoods: boolean;
  send(message: object): Answer;
  loadFoods(text: Uint8Array): Answer;
}

const utc = () => `${new Date().toISOString().slice(0, 19)}Z`;
const failure = (code: ErrorCode, message: string): ErrorBody => ({ code, message, details: {} });

// ---- database ----

const done = <T>(r: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
const committed = (tx: IDBTransaction) =>
  new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
  });

let opening: Promise<IDBDatabase> | null = null;

function database(): Promise<IDBDatabase> {
  opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB, DB_VERSION);
    let gaveUp = false;
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(OLD)) db.createObjectStore(OLD);
      for (const t of TABLES) db.createObjectStore(t, { keyPath: 'id' });
      db.createObjectStore('setting', { keyPath: 'key' });
      db.createObjectStore('meta');
    };
    req.onblocked = () => {
      // A tab with the first version is open. It goes on once that is closed; don't wait for it.
      gaveUp = true;
      reject(failure('storage', 'An older version is open in another tab. Close that tab and try again.'));
    };
    req.onerror = () => {
      const newer = req.error?.name === 'VersionError';
      reject(newer ? failure('newer_schema', 'This data was written by a newer version of the app') : req.error);
    };
    req.onsuccess = () => {
      const db = req.result;
      if (gaveUp) return db.close();
      const forget = () => {
        db.close();
        opening = null;
      };
      db.onversionchange = forget;
      db.onclose = forget;
      resolve(db);
    };
  }).catch((e) => {
    opening = null;
    throw e;
  });
  return opening;
}

/** Writes what changed and the new count in one transaction. */
async function write(db: IDBDatabase, c: Changes | undefined, rev: number, more?: (tx: IDBTransaction) => void) {
  const tx = db.transaction([...TABLES, 'setting', 'meta', OLD], 'readwrite');
  const end = committed(tx);
  try {
    if (c?.cleared) for (const t of [...TABLES, 'setting']) tx.objectStore(t).clear();
    for (const [t, rows] of Object.entries(c?.rows ?? {})) for (const r of rows) tx.objectStore(t).put(r);
    for (const s of c?.settings ?? []) tx.objectStore('setting').put(s);
    more?.(tx);
    tx.objectStore('meta').put(SCHEMA, 'schema');
    tx.objectStore('meta').put(rev, 'rev');
  } catch (e) {
    // Otherwise the part before the error would be saved.
    tx.abort();
    await end.catch(() => {});
    throw e;
  }
  await end;
}

// ---- engine ----

interface Exports {
  memory: WebAssembly.Memory;
  alloc(len: number): number;
  call(ptr: number, len: number): number;
  load_foods(ptr: number, len: number): number;
}

let compiling: Promise<WebAssembly.Module> | null = null;
let engine: Engine | null = null;

async function download(file: string, version: string): Promise<Response> {
  if (__NATIVE_MOBILE__) {
    const data = mobileWindow.macrologEmbeddedAssets?.[file];
    if (!data) throw new Error(`Missing embedded asset: ${file}`);
    const decoded = atob(data.slice(data.indexOf(',') + 1));
    return new Response(Uint8Array.from(decoded, (char) => char.charCodeAt(0)));
  }
  const res = await fetch(`${import.meta.env.BASE_URL}${file}?v=${version}`);
  if (!res.ok) throw new Error(`${file}: ${res.status}`);
  return res;
}

async function start(): Promise<Engine> {
  compiling ??= download('macrolog.wasm', __WASM_VERSION__)
    .then((r) => r.arrayBuffer())
    .then((b) => WebAssembly.compile(b));
  let module;
  try {
    module = await compiling;
  } catch (e) {
    compiling = null;
    throw failure('unreachable', `The app couldn't be loaded completely: ${e}`);
  }
  let x: Exports;
  const random = (ptr: number, len: number) => {
    crypto.getRandomValues(new Uint8Array(x.memory.buffer, ptr, len));
  };
  x = (await WebAssembly.instantiate(module, { host: { random } })).exports as unknown as Exports;
  const run = (f: Exports['call'], bytes: Uint8Array): Answer => {
    const ptr = x.alloc(bytes.length);
    new Uint8Array(x.memory.buffer, ptr, bytes.length).set(bytes);
    const out = f(ptr, bytes.length);
    const len = new DataView(x.memory.buffer).getUint32(out, true);
    return JSON.parse(new TextDecoder().decode(new Uint8Array(x.memory.buffer, out + 4, len)));
  };
  return {
    rev: -1,
    hasFoods: false,
    send: (m) => run(x.call, new TextEncoder().encode(JSON.stringify(m))),
    loadFoods: (text) => run(x.load_foods, text),
  };
}

/** The engine with the records of now. */
async function current(db: IDBDatabase): Promise<Engine> {
  const meta = db.transaction('meta').objectStore('meta');
  const read = (key: string): Promise<number | undefined> => done(meta.get(key));
  const [schema, rev = 0] = await Promise.all([read('schema'), read('rev')]);
  if (schema !== undefined && schema > SCHEMA) throw failure('newer_schema', 'This data was written by a newer version of the app');
  if (engine?.rev === rev) return engine;

  const e = engine ?? (await start());
  engine = e;
  const old = schema === undefined ? await done(db.transaction(OLD).objectStore(OLD).get('state')) : undefined;
  let a: Answer;
  if (old) {
    a = e.send({ upgrade: { state: old, utc: utc() } });
  } else {
    const tx = db.transaction([...TABLES, 'setting']);
    const all = await Promise.all([...TABLES, 'setting'].map((t) => done(tx.objectStore(t).getAll())));
    const settings = all.pop();
    a = e.send({ open: { rows: Object.fromEntries(TABLES.map((t, i) => [t, all[i]])), settings, utc: utc() } });
  }
  if (a.error) throw a.error;
  if (a.changes || schema === undefined) {
    await write(db, a.changes, rev + 1, (tx) => {
      if (old) tx.objectStore(OLD).put(old, 'state.v1-backup');
    });
    e.rev = rev + 1;
  } else {
    e.rev = rev;
  }
  return e;
}

/** Runs with the engine while no other tab does. Afterwards the changes are in the database. */
function exclusive(work: (e: Engine) => Answer, more?: (tx: IDBTransaction) => void): Promise<Answer> {
  return navigator.locks.request('macrolog', async () => {
    try {
      const db = await database();
      const e = await current(db);
      const a = work(e);
      if (a.changes) {
        await write(db, a.changes, e.rev + 1, more);
        e.rev++;
      }
      return a;
    } catch (e) {
      // Nothing was written. What the engine has in memory may be ahead, so it starts again.
      engine = null;
      throw e;
    }
  });
}

// ---- food table ----

let foods: Promise<Uint8Array> | null = null;
let idle = 0;

function foodTable(): Promise<Uint8Array> {
  foods ??= download('foods.bin', __FOODS_VERSION__)
    .then((r) => new Response(r.body!.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer())
    .then((b) => new Uint8Array(b))
    .catch((e) => {
      // The next call that needs it tries again.
      foods = null;
      throw e;
    });
  return foods;
}

function useFoods(e: Engine, text: Uint8Array | null) {
  if (!text || e.hasFoods) return;
  if (e.loadFoods(text).error) foods = null;
  else e.hasFoods = true;
}

/** Gets the table once the first screen is there and nothing happens. */
function getFoodsLater() {
  if (foods) return;
  clearTimeout(idle);
  idle = window.setTimeout(() => {
    const go = () =>
      foodTable()
        .then((text) => exclusive((e) => (useFoods(e, text), {})))
        .catch(() => {});
    if ('requestIdleCallback' in window) requestIdleCallback(go, { timeout: 5000 });
    else go();
  }, 1000);
}

const needsFoods = (op: string, args: object) =>
  op === 'search_table' || op === 'parse_text' || /"(food_id|id)":-/.test(JSON.stringify(args));

// ---- calls ----

export const localCall: Transport = async (req) => {
  if (nativeMobile) return mobileCall(req);
  // Without the table the engine says so itself, or does without it.
  const text = needsFoods(req.op, req.args) ? await foodTable().catch(() => null) : null;
  const wipe = (tx: IDBTransaction) => {
    if (req.op === 'delete_all_data') tx.objectStore(OLD).clear();
  };
  let a = await exclusive((e) => {
    useFoods(e, text);
    return e.send({ rpc: req });
  }, wipe);
  if (a.fetch) {
    const { url, resume: token } = a.fetch;
    const reply = await get(url);
    a = await exclusive((e) => e.send({ resume: { token, reply } }));
  }
  getFoodsLater();
  if (a.error) throw a.error;
  // Asks the browser not to clear the data when space runs low.
  if (req.op === 'give_consent' || req.op === 'import_data') navigator.storage?.persist?.().catch(() => {});
  return a.ok;
};

// ---- React Native storage ----
// One WebView owns the engine. A native SQLite transaction replaces its persisted record
// snapshot before a mutation returns, including deletes. A failed write discards the engine.
interface MobileSnapshot {
  schema: number;
  rows: Changes['rows'];
  settings: Changes['settings'];
}
let mobileState: MobileSnapshot | null = null;
let mobileQueue: Promise<unknown> = Promise.resolve();

function mergeRecords<T, K extends keyof T>(previous: T[], changed: T[], key: K): T[] {
  const rows = new Map(previous.map((r) => [r[key], r]));
  for (const r of changed) rows.set(r[key], r);
  return [...rows.values()];
}

async function saveMobile(changes: Changes | undefined) {
  if (!changes) return;
  const current = mobileState!;
  const next: MobileSnapshot = {
    schema: SCHEMA,
    rows: changes.cleared ? {} : { ...current.rows },
    settings: mergeRecords(changes.cleared ? [] : current.settings, changes.settings, 'key'),
  };
  for (const [table, rows] of Object.entries(changes.rows)) {
    if (!TABLES.includes(table)) throw new Error(`Unknown table: ${table}`);
    next.rows[table] = mergeRecords(next.rows[table] ?? [], rows, 'id');
  }
  await nativeRequest('save', next);
  mobileState = next;
}

const mobileCall: Transport = (req) => {
  const work = mobileQueue.then(async () => {
    try {
      if (!mobileState || !engine) {
        const saved = await nativeRequest<MobileSnapshot | null>('load');
        if (saved && saved.schema > SCHEMA) throw failure('newer_schema', 'This data was written by a newer version');
        mobileState = saved ?? { schema: SCHEMA, rows: {}, settings: [] };
        engine = await start();
        const opened = engine.send({ open: { ...mobileState, utc: utc() } });
        if (opened.error) throw opened.error;
        await saveMobile(opened.changes);
      }
      const e = engine;
      if (needsFoods(req.op, req.args)) useFoods(e, await foodTable().catch(() => null));
      let a = e.send({ rpc: req });
      await saveMobile(a.changes);
      if (a.fetch) {
        const reply = await nativeRequest<Awaited<ReturnType<typeof get>>>('fetch', a.fetch.url);
        a = e.send({ resume: { token: a.fetch.resume, reply } });
        await saveMobile(a.changes);
      }
      if (a.error) throw a.error;
      return a.ok;
    } catch (error) {
      engine = null;
      mobileState = null;
      throw error;
    }
  });
  mobileQueue = work.catch(() => {});
  return work;
};

/** Status 0 when there's no answer. */
async function get(url: string) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(10_000), credentials: 'omit', referrerPolicy: 'no-referrer' });
    const wait = Number.parseInt(res.headers.get('retry-after') ?? '', 10);
    return { status: res.status, body: await res.text(), retry_after_s: Number.isNaN(wait) ? null : wait };
  } catch {
    return { status: 0, body: '', retry_after_s: null };
  }
}

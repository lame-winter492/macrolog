// Reading a code from the camera, a photo or the keyboard, and what to do with what it says.
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { act } from '../actions';
import { api, type CodeResult, type Food } from '../api';
import { TextField } from '../components/Fields';
import { FoodRow, TableGroup, arrowThrough, useOwnFoods } from '../components/FoodList';
import { Icon } from '../components/Icon';
import { errorText } from '../components/States';
import { toast } from '../components/Toast';
import { asApiError, useDebounced } from '../data';
import { t } from '../strings';
import { adding, draftOf, emptyDraft, foodForm, scanning } from '../ui';
import { Problem } from './Online';
import { readPhoto, startCamera, type ScanCode, type CameraRequest, type Facing } from './scan-camera';
import '../css/scanner.css';

type Answer = Exclude<CodeResult, { kind: 'own' } | { kind: 'found' }>;
type ScanSource = 'add' | 'foods';
type ScanProps = { source: ScanSource; onFood: (f: Food) => void; onSearch: () => void };

const sourceOpen = (source: ScanSource) => source === 'add' ? adding.get() !== null : scanning.get();
const subscribeSource = (source: ScanSource, listener: () => void) =>
  source === 'add' ? adding.subscribe(listener) : scanning.subscribe(listener);

/** The whole way from a code to a food. `onFood` gets one that is saved. */
export function ScanFlow(props: ScanProps) {
  const add = adding.use();
  const foods = scanning.use();
  const open = props.source === 'add' ? add !== null : foods;
  // Sheets retain their children briefly during exit. End this session as soon
  // as its owner closes, while retaining the surrounding fullscreen layout.
  return <div class="scan-flow">{open && <ScanSession {...props} />}</div>;
}

function ScanSession(props: ScanProps) {
  const [asked, setAsked] = useState<ScanCode | null>(null);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [attaching, setAttaching] = useState(false);
  const pending = useRef(false);
  const query = useRef<ScanCode | null>(null);
  const mounted = useRef(true);
  const resultPane = useRef<HTMLDivElement>(null);
  const live = () => mounted.current && sourceOpen(props.source);
  useLayoutEffect(() => {
    mounted.current = true;
    const off = subscribeSource(props.source, () => {
      if (!sourceOpen(props.source)) mounted.current = false;
    });
    return () => { mounted.current = false; off(); };
  }, [props.source]);
  useLayoutEffect(() => {
    if (!busy && !attaching && (answer || failure) && answer?.kind !== 'invalid') {
      resultPane.current?.focus({ preventScroll: true });
    }
  }, [answer, failure, busy, attaching]);

  const onFood = (food: Food) => { if (live()) props.onFood(food); };

  const reset = () => {
    query.current = null;
    setAsked(null);
    setAnswer(null);
    setFailure(null);
    setAttaching(false);
  };
  const look = async (code: string, format: string | null) => {
    if (!live() || pending.current || !code.trim()) return;
    pending.current = true;
    const request = { code, format };
    query.current = request;
    setAsked(request);
    setAnswer(null);
    setFailure(null);
    setAttaching(false);
    setBusy(true);
    try {
      const r = await api.lookupCode(code, format);
      if (!live()) return;
      if (r.kind === 'own') onFood(r.food);
      else if (r.kind === 'found') {
        foodForm.set({
          draft: r.draft,
          note: r.catalog_source ? t.add.catalogCheck : t.scan.result.found,
          labelSource: r.catalog_source,
          onSaved: onFood,
        });
        reset();
      } else setAnswer(r);
    } catch (e) {
      if (live()) setFailure(errorText(asApiError(e)));
    } finally {
      pending.current = false;
      if (live()) setBusy(false);
    }
  };
  const retry = () => {
    // The consent action can finish after the user has left this result.
    if (asked && query.current === asked) void look(asked.code, asked.format);
  };
  const create = (code: string | null) => {
    if (live()) foodForm.set({ draft: emptyDraft({ code }), onSaved: onFood });
  };
  const attach = async (f: Food, code: string) => {
    if (!live() || pending.current) return;
    pending.current = true;
    setBusy(true);
    try {
      const saved = await act(() => api.saveFood({ ...draftOf(f), code }, f.accepted_warnings));
      if (!saved) return;
      toast(t.scan.attached(saved.name));
      onFood(saved);
    } finally {
      pending.current = false;
      if (live()) setBusy(false);
    }
  };

  if (busy && !attaching) return <div class="scan-progress" role="status"><p>{t.scan.looking}</p><p class="scan-code">{asked?.code}</p></div>;
  if (!asked) return <Scanner source={props.source} onCode={({ code, format }) => void look(code, format)} />;
  const s = t.scan;
  const again = (
    <button type="button" class="btn quiet" onClick={reset}>
      {s.again}
    </button>
  );
  if (failure) return (
    <div class="stack scan-answer" ref={resultPane} tabIndex={-1}>
      <p class="scan-code">{asked.code}</p>
      <p role="alert">{failure}</p>
      <div class="actions"><button class="btn primary" type="button" onClick={retry}>{t.common.tryAgain}</button>{again}</div>
    </div>
  );
  if (!answer) return null;
  if (answer.kind === 'invalid')
    return (
      <div class="stack">
        <CodeField key={asked.code} start={asked.code} error={s.result.invalid} onCode={(c) => void look(c, null)} />
        <div class="actions">{again}</div>
      </div>
    );
  if (attaching && answer.kind === 'custom') return <AttachList busy={busy} onPick={(f) => void attach(f, answer.code)} onBack={() => setAttaching(false)} />;
  return (
    <div class="stack scan-answer" ref={resultPane} tabIndex={-1}>
      <p class="scan-code" role="status">{asked.code}</p>
      {(answer.kind === 'lookup_off' || answer.kind === 'offline' || answer.kind === 'rate_limited') && (
        <>
          <div class="stack-s">
            <Problem problem={answer} what="code" retry={retry} onNotNow={reset} />
          </div>
          <div class="actions">
            <button type="button" class="btn" onClick={() => create(answer.code ?? asked.code)}>
              {s.addYourself}
            </button>
            {again}
          </div>
        </>
      )}
      {answer.kind === 'not_found' && (
        <>
          <p role="status">{s.result.not_found}</p>
          <div class="actions">
            <button type="button" class="btn primary" onClick={() => create(answer.code)}>
              {s.addYourself}
            </button>
            <button type="button" class="btn" onClick={props.onSearch}>
              {s.searchFoods}
            </button>
            {again}
          </div>
        </>
      )}
      {answer.kind === 'restricted' && (
        <>
          <p role="status">{s.result.restricted}</p>
          <div class="actions">
            <button type="button" class="btn primary" onClick={props.onSearch}>
              {s.searchFoods}
            </button>
            <button type="button" class="btn" onClick={() => create(null)}>
              {t.add.newFood}
            </button>
            {again}
          </div>
        </>
      )}
      {answer.kind === 'custom' && (
        <>
          <p role="status">{s.result.custom}</p>
          <div class="actions">
            <button type="button" class="btn primary" onClick={() => create(answer.code)}>
              {s.newWithCode}
            </button>
            <button type="button" class="btn" onClick={() => setAttaching(true)}>
              {s.attach}
            </button>
            {again}
          </div>
        </>
      )}
    </div>
  );
}

function AttachList(props: { busy: boolean; onPick: (f: Food) => void; onBack: () => void }) {
  const [text, setText] = useState('');
  const field = useRef<HTMLInputElement>(null);
  const query = useDebounced(text.trim(), 60);
  const own = useOwnFoods(query);
  useLayoutEffect(() => { field.current?.focus({ preventScroll: true }); }, []);
  return (
    <div onKeyDown={arrowThrough} aria-busy={props.busy}>
      <div inert={props.busy}>
        <TextField label={t.scan.attachTitle} value={text} onChange={setText} search inputRef={field} />
        <ul class="food-list">{own.data?.items.map((f) => <FoodRow key={f.id} food={f} onOpen={() => props.onPick(f)} />)}</ul>
        <TableGroup query={query} render={(h) => <FoodRow key={h.food.id} food={h.food} matched={h.matched} onOpen={() => props.onPick(h.food)} />} />
      </div>
      {props.busy && <p role="status">{t.common.loading}</p>}
      <div class="actions" style={{ marginTop: '16px' }}>
        <button type="button" class="btn quiet" onClick={props.onBack} disabled={props.busy}>
          {t.common.back}
        </button>
      </div>
    </div>
  );
}

function CodeField(props: { start?: string; error?: string; onCode: (c: string) => void; autofocus?: boolean }) {
  const [typed, setTyped] = useState(props.start ?? '');
  const field = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    if (props.autofocus || props.error) field.current?.focus({ preventScroll: true });
  }, []);
  return (
    <form
      class="code-field"
      onSubmit={(e) => {
        e.preventDefault();
        if (typed.trim()) props.onCode(typed.trim());
      }}
    >
      <TextField label={t.scan.code} value={typed} onChange={setTyped} maxLength={200} error={typed === props.start && props.error} inputRef={field} />
      <button type="submit" class="btn primary" disabled={!typed.trim()}>
        {t.scan.use}
      </button>
    </form>
  );
}

type ScanMode = 'camera' | 'manual' | 'picking' | 'reading' | 'photo-failed';
type CameraState = 'starting' | 'on' | 'blocked' | 'noCamera' | 'failed';

function Scanner(props: { source: ScanSource; onCode: (result: ScanCode) => void }) {
  const s = t.scan;
  const video = useRef<HTMLVideoElement>(null);
  const guide = useRef<HTMLDivElement>(null);
  const [attempt, retry] = useState(0);
  const [mode, setMode] = useState<ScanMode>('camera');
  const [visible, setVisible] = useState(() => document.visibilityState !== 'hidden');
  const formOpen = !!foodForm.use();
  const [request, setRequest] = useState<CameraRequest>({ facing: 'environment' });
  const [activeFacing, setActiveFacing] = useState<Facing>('environment');
  const currentId = useRef('');
  const restore = useRef<Facing | null>(null);
  const [singleSide, setSingleSide] = useState(false);
  const [cameraCount, setCameraCount] = useState<number | null>(null);
  const [state, setState] = useState<CameraState>('starting');
  const cameraFailed = useRef(false);
  const cameraStop = useRef<(() => void) | null>(null);
  const photoJob = useRef<AbortController | null>(null);
  const sent = useRef(false);
  const mounted = useRef(true);
  const live = () => mounted.current && sourceOpen(props.source);
  const stopCamera = () => {
    cameraStop.current?.();
    cameraStop.current = null;
  };
  const stopPhoto = () => {
    photoJob.current?.abort();
    photoJob.current = null;
  };
  const finish = (result: ScanCode) => {
    if (!result.code.trim() || sent.current || !live() || foodForm.get()) return;
    sent.current = true;
    stopCamera();
    stopPhoto();
    props.onCode(result);
  };

  useLayoutEffect(() => {
    mounted.current = true;
    const hide = () => {
      stopCamera();
      if (!cameraFailed.current) setState('starting');
      setVisible(false);
    };
    const show = () => setVisible(document.visibilityState !== 'hidden');
    const visibility = () => document.visibilityState === 'hidden' ? hide() : show();
    const owner = subscribeSource(props.source, () => {
      if (sourceOpen(props.source)) return;
      mounted.current = false;
      stopCamera();
      stopPhoto();
    });
    const form = foodForm.subscribe(() => {
      if (foodForm.get()) {
        stopCamera();
        if (photoJob.current) {
          stopPhoto();
          setMode('camera');
        }
      }
    });
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('pagehide', hide);
    window.addEventListener('pageshow', show);
    return () => {
      mounted.current = false;
      owner();
      form();
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('pagehide', hide);
      window.removeEventListener('pageshow', show);
      stopCamera();
      stopPhoto();
    };
  }, [props.source]);

  useLayoutEffect(() => {
    if (mode !== 'camera' || !visible || formOpen || !live() || sent.current || cameraFailed.current || !video.current || !guide.current) return;
    setState('starting');
    const stop = startCamera(video.current, guide.current, request, {
      ready: (facing, id) => {
        setActiveFacing(facing);
        currentId.current = id;
        restore.current = null;
        setState('on');
      },
      devices: setCameraCount,
      result: finish,
      error: (e) => {
        const name = e instanceof Error ? e.name : '';
        if (restore.current && name !== 'NotAllowedError' && name !== 'SecurityError') {
          const previous = restore.current;
          restore.current = null;
          setSingleSide(true);
          setRequest({ facing: previous });
          return;
        }
        cameraFailed.current = true;
        setState(name === 'NotAllowedError' || name === 'SecurityError' ? 'blocked' : name === 'NotFoundError' || name === 'OverconstrainedError' ? 'noCamera' : 'failed');
      },
    });
    cameraStop.current = stop;
    return () => {
      stop();
      if (cameraStop.current === stop) cameraStop.current = null;
    };
  }, [mode, request, attempt, visible, formOpen, props.source]);

  const resume = (defaultCamera = false) => {
    stopCamera();
    stopPhoto();
    cameraFailed.current = false;
    if (defaultCamera) { restore.current = null; setSingleSide(false); setRequest({ facing: 'environment' }); }
    setState('starting');
    setMode('camera');
    retry((n) => n + 1);
  };
  const manual = () => {
    stopCamera();
    stopPhoto();
    setMode('manual');
  };
  const pickPhoto = () => {
    stopCamera();
    stopPhoto();
    setMode('picking');
  };
  const photo = async (file: File) => {
    stopCamera();
    stopPhoto();
    const job = new AbortController();
    photoJob.current = job;
    setMode('reading');
    try {
      const result = await readPhoto(file, job.signal);
      if (!live() || photoJob.current !== job) return;
      if (result.code) finish(result);
      else setMode('photo-failed');
    } catch {
      if (live() && photoJob.current === job) setMode('photo-failed');
    } finally {
      if (photoJob.current === job) photoJob.current = null;
    }
  };

  if (mode === 'manual') return (
    <div class="stack">
      <CodeField onCode={(code) => finish({ code, format: null })} autofocus />
      <button type="button" class="btn" onClick={() => resume()}>
        <Icon name="barcode.viewfinder" size={20} />{s.camera}
      </button>
    </div>
  );

  const on = mode === 'camera' && state === 'on' && visible && !formOpen;
  const failed = mode === 'camera' && state !== 'starting' && state !== 'on';
  const note = mode === 'reading' ? s.reading : mode === 'photo-failed' ? s.photoNone : mode === 'picking' ? s.photo : on ? s.aim : failed ? s[state] : s.starting;
  const target = activeFacing === 'environment' ? 'user' : 'environment';
  const flipLabel = target === 'user' ? s.useFront : s.useRear;
  return (
    <div class={`scanner${on ? ' scanner-on' : ''}`}>
      <video class="scanner-preview" ref={video} muted playsInline autoPlay aria-hidden="true" />
      <div class="scanner-stage" aria-hidden="true">
        <div class="scanner-guide" ref={guide}>
          <i /><i /><i /><i />
          {on ? <span class="scanner-line" /> : <Icon name="barcode.viewfinder" size={42} />}
        </div>
      </div>
      {on && !singleSide && cameraCount !== 1 && (
        <button type="button" class="scanner-flip" aria-label={flipLabel} title={flipLabel} onClick={() => {
          stopCamera();
          setState('starting');
          restore.current = activeFacing;
          setRequest({ facing: target, exact: true, avoid: currentId.current });
        }}>
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor"
            stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M3 9V7a1 1 0 0 1 1-1h4l2-2h4l2 2h4a1 1 0 0 1 1 1v2M21 15v3a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-3"/>
            <path d="M6.5 12a5.6 5.6 0 0 1 9.8-2.6L18 11m0-3.5V11h-3.5M17.5 13a5.6 5.6 0 0 1-9.8 2.6L6 14m0 3.5V14h3.5"/>
          </svg>
        </button>
      )}
      <div class="scanner-controls">
        <p class="scanner-status" role="status">{note}</p>
        {(failed || mode !== 'camera') && <button class="btn scanner-retry" type="button" onClick={() => resume(failed)}>
          <Icon name="barcode.viewfinder" size={20} />{failed ? t.common.tryAgain : s.camera}
        </button>}
        <div class="scanner-options">
          <button class="btn" type="button" onClick={manual}>{s.code}</button>
          <label class="btn scanner-file">
            <Icon name="photo" size={20} />{s.photo}
            <input
              type="file"
              accept="image/*"
              aria-label={s.photo}
              onClick={pickPhoto}
              onCancel={() => { if (mode === 'picking') resume(); }}
              onChange={(e) => {
                const input = e.currentTarget;
                const file = input.files?.[0];
                input.value = '';
                if (file) void photo(file);
                else resume();
              }}
            />
          </label>
        </div>

      </div>
    </div>
  );
}

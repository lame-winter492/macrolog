// Reading a code from the camera, a photo or the keyboard, and what to do with what it says.
import type { IScannerControls } from '@zxing/browser';
import { useEffect, useRef, useState } from 'preact/hooks';
import { act, fail } from '../actions';
import { api, type CodeResult, type Food } from '../api';
import { TextField } from '../components/Fields';
import { FoodRow, TableGroup, arrowThrough, useOwnFoods } from '../components/FoodList';
import { Icon } from '../components/Icon';
import { toast } from '../components/Toast';
import { useDebounced } from '../data';
import { t } from '../strings';
import { draftOf, emptyDraft, foodForm } from '../ui';
import { Problem } from './Online';

// Loaded on first use: the reading library is larger than the rest of the app.
const zxing = () => import('@zxing/browser');

type Answer = Exclude<CodeResult, { kind: 'own' } | { kind: 'found' }>;

/** The whole way from a code to a food. `onFood` gets one that is saved. */
export function ScanFlow(props: { onFood: (f: Food) => void; onSearch: () => void }) {
  const [asked, setAsked] = useState<{ code: string; format: string | null } | null>(null);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [busy, setBusy] = useState(false);
  const [attaching, setAttaching] = useState(false);

  const reset = () => {
    setAsked(null);
    setAnswer(null);
    setAttaching(false);
  };
  const look = async (code: string, format: string | null) => {
    setAsked({ code, format });
    setBusy(true);
    try {
      const r = await api.lookupCode(code, format);
      if (r.kind === 'own') props.onFood(r.food);
      else if (r.kind === 'found') {
        foodForm.set({ draft: r.draft, note: t.scan.result.found, onSaved: props.onFood });
        reset();
      } else setAnswer(r);
    } catch (e) {
      fail(e);
      reset();
    } finally {
      setBusy(false);
    }
  };
  const create = (code: string | null) => foodForm.set({ draft: emptyDraft({ code }), onSaved: props.onFood });
  const attach = async (f: Food, code: string) => {
    const saved = await act(() => api.saveFood({ ...draftOf(f), code }, f.accepted_warnings));
    if (!saved) return;
    toast(t.scan.attached(saved.name));
    props.onFood(saved);
  };

  if (busy) return <p class="scan-note ink-2" role="status">{t.scan.looking}</p>;
  if (!answer || !asked) return <Scanner onCode={(c, f) => void look(c, f)} />;
  const s = t.scan;
  const again = (
    <button type="button" class="btn quiet" onClick={reset}>
      {s.again}
    </button>
  );
  if (answer.kind === 'invalid')
    return (
      <div class="stack">
        <CodeField start={asked.code} error={s.result.invalid} onCode={(c) => void look(c, null)} />
        <div class="actions">{again}</div>
      </div>
    );
  if (attaching && answer.kind === 'custom') return <AttachList onPick={(f) => void attach(f, answer.code)} onBack={() => setAttaching(false)} />;
  return (
    <div class="stack scan-answer" role="status">
      <p class="code ink-3">{asked.code}</p>
      {(answer.kind === 'lookup_off' || answer.kind === 'offline' || answer.kind === 'rate_limited') && (
        <>
          <div class="stack-s">
            <Problem problem={answer} what="code" retry={() => void look(asked.code, asked.format)} onNotNow={reset} />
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
          <p>{s.result.not_found}</p>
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
          <p>{s.result.restricted}</p>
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
          <p>{s.result.custom}</p>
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

function AttachList(props: { onPick: (f: Food) => void; onBack: () => void }) {
  const [text, setText] = useState('');
  const query = useDebounced(text.trim(), 60);
  const own = useOwnFoods(query);
  return (
    <div onKeyDown={arrowThrough}>
      <TextField label={t.scan.attachTitle} value={text} onChange={setText} search autofocus />
      <ul class="food-list">{own.data?.items.map((f) => <FoodRow key={f.id} food={f} onOpen={() => props.onPick(f)} />)}</ul>
      <TableGroup query={query} render={(h) => <FoodRow key={h.food.id} food={h.food} matched={h.matched} onOpen={() => props.onPick(h.food)} />} />
      <div class="actions" style={{ marginTop: '16px' }}>
        <button type="button" class="btn quiet" onClick={props.onBack}>
          {t.common.back}
        </button>
      </div>
    </div>
  );
}

function CodeField(props: { start?: string; error?: string; onCode: (c: string) => void; autofocus?: boolean }) {
  const [typed, setTyped] = useState(props.start ?? '');
  return (
    <form
      class="code-field"
      onSubmit={(e) => {
        e.preventDefault();
        if (typed.trim()) props.onCode(typed.trim());
      }}
    >
      <TextField label={t.scan.code} value={typed} onChange={setTyped} maxLength={200} error={typed === props.start && props.error} autofocus={props.autofocus || !!props.error} />
      <button type="submit" class="btn primary" disabled={!typed.trim()}>
        {t.scan.use}
      </button>
    </form>
  );
}

function Scanner(props: { onCode: (code: string, format: string | null) => void }) {
  const s = t.scan;
  const video = useRef<HTMLVideoElement>(null);
  const [attempt, retry] = useState(0);
  const [manual, setManual] = useState(false);
  const paused = !!foodForm.use() || manual;
  const [cameras, setCameras] = useState<MediaDeviceInfo[]>([]);
  const [camera, setCamera] = useState('');
  const [state, setState] = useState<'starting' | 'on' | 'none'>('starting');
  const [note, setNote] = useState(s.starting);
  const sent = useRef(false);
  const finish = (code: string, format: string | null) => {
    if (!code.trim() || sent.current) return;
    sent.current = true;
    props.onCode(code.trim(), format);
  };

  useEffect(() => {
    if (paused) return;
    let controls: IScannerControls | undefined;
    let off = false;
    setState('starting');
    setNote(s.starting);
    void (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new DOMException('', 'NotFoundError');
        const { BrowserMultiFormatReader, BarcodeFormat } = await zxing();
        if (off) return;
        controls = await new BrowserMultiFormatReader().decodeFromVideoDevice(camera || undefined, video.current!, (r, _e, c) => {
          if (off || !r || !r.getText().trim()) return;
          c.stop();
          finish(r.getText(), BarcodeFormat[r.getBarcodeFormat()] ?? null);
        });
        if (off) return controls.stop();
        setState('on');
        setNote(s.aim);
        const current = (video.current?.srcObject as MediaStream | null)?.getVideoTracks()[0]?.getSettings().deviceId;
        const list = await BrowserMultiFormatReader.listVideoInputDevices().catch(() => []);
        if (current) list.sort((a, b) => Number(b.deviceId === current) - Number(a.deviceId === current));
        if (!off) setCameras(list);
      } catch (e) {
        if (off) return;
        const name = e instanceof Error ? e.name : '';
        setState('none');
        setNote(name === 'NotAllowedError' || name === 'SecurityError' ? s.blocked : name === 'NotFoundError' || name === 'OverconstrainedError' ? s.noCamera : s.failed);
      }
    })();
    return () => {
      off = true;
      controls?.stop();
    };
  }, [camera, attempt, paused]);

  const photo = async (file: File | undefined) => {
    if (!file) return;
    const url = URL.createObjectURL(file);
    const before = note;
    setNote(s.reading);
    try {
      const { BrowserMultiFormatReader, BarcodeFormat } = await zxing();
      const r = await new BrowserMultiFormatReader().decodeFromImageUrl(url);
      setNote(before);
      finish(r.getText(), BarcodeFormat[r.getBarcodeFormat()] ?? null);
    } catch {
      setNote(s.photoNone);
    } finally {
      URL.revokeObjectURL(url);
    }
  };

  if (manual) return (
    <div class="stack">
      <CodeField onCode={(c) => finish(c, null)} autofocus />
      <button type="button" class="btn" onClick={() => setManual(false)}>
        <Icon name="barcode.viewfinder" size={20} />{s.camera}
      </button>
    </div>
  );

  return (
    <div class="scanner">
      <div>
        <div class={`viewfinder ${state}`} hidden={state === 'none'}>
          <video ref={video} muted playsInline />
          <div class="scan-frame" aria-hidden="true">
            <i /><i /><i /><i />
            {state === 'starting' && <Icon name="barcode.viewfinder" size={52} />}
          </div>
        </div>
        <p class="scan-note" role="status">
          {note}
        </p>
      </div>
      {state === 'none' && <button class="btn primary" type="button" onClick={() => { setCamera(''); retry(attempt + 1); }}>
        <Icon name="barcode.viewfinder" size={22} />{s.again}
      </button>}
      <div class="scan-options">
        <button class="btn" type="button" onClick={() => setManual(true)}>{s.code}</button>
        <label class="btn file">
          <Icon name="photo" size={16} />
          {s.photo}
          <input
            type="file"
            accept="image/*"
            onChange={(e) => {
              const input = e.currentTarget;
              void photo(input.files?.[0]).then(() => (input.value = ''));
            }}
          />
        </label>
      </div>
      {state === 'on' && cameras.length > 1 && (
          <label class="box select camera">
            <span class="sr">{s.camera}</span>
            <select value={camera} onChange={(e) => setCamera(e.currentTarget.value)}>
              {cameras.map((c, i) => (
                <option key={c.deviceId} value={c.deviceId}>
                  {c.label || s.cameraN(i + 1)}
                </option>
              ))}
            </select>
            <Icon name="chevron.down" size={14} />
          </label>
        )}
    </div>
  );
}

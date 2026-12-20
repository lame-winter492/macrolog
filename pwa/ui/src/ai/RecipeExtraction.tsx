import { useEffect, useId, useRef, useState } from 'preact/hooks';
import type { LogItem } from '../api';
import type { Item } from '../components/Items';
import { t } from '../strings';
import { KeySetting } from './AiSettings';
import { AiError, extractIngredients, MAX_INPUT, type ExtractedIngredient, type ExtractionError } from './extract';
import { IngredientReview, type RecipeSelection } from './IngredientReview';
import { preparePhoto } from './photo';
import { aiPreferences, providers } from './preferences';
import { useDictation } from './speech';
import { aiWords } from './strings';
import '../css/ai.css';

export function RecipeExtraction({ initialText, onApply, onLog, onBack, onDirty, saveDirect }: {
  initialText: string;
  onApply: (items: Item[], selection: RecipeSelection) => void | Promise<void>;
  saveDirect?: boolean;
  onLog?: (items: LogItem[]) => Promise<boolean>;
  onBack: () => void;
  onDirty: () => void;
}) {
  const prefs = aiPreferences.use();
  const x = aiWords();
  const id = useId();
  const [text, setText] = useState(initialText.slice(0, MAX_INPUT));
  const [error, setError] = useState<ExtractionError | 'noIngredients' | null>(null);
  const [busy, setBusy] = useState(false);
  const [ingredients, setIngredients] = useState<ExtractedIngredient[] | null>(null);
  const [photo, setPhoto] = useState<string | undefined>();
  const [photoBusy, setPhotoBusy] = useState(false);
  const [photoFailed, setPhotoFailed] = useState(false);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);

  const change = (value: string) => {
    setText(value);
    onDirty();
    setError(null);
  };
  const speechBase = useRef('');
  const autoExtract = useRef(false);
  const speech = useDictation((value) => {
    setText(`${speechBase.current.trimEnd()}${speechBase.current.trim() ? '\n' : ''}${value}`.slice(0, MAX_INPUT));
    onDirty();
    setError(null);
  });
  const choosePhoto = async (file: File) => {
    setPhoto(undefined);
    setPhotoFailed(false);
    setPhotoBusy(true);
    setError(null);
    onDirty();
    try {
      setPhoto(await preparePhoto(file));
    } catch {
      setPhotoFailed(true);
    } finally {
      setPhotoBusy(false);
    }
  };
  const extract = async () => {
    if (pending.current || speech.listening || photoBusy) return;
    const request = new AbortController();
    pending.current = request;
    setBusy(true);
    setError(null);
    onDirty();
    try {
      const result = await extractIngredients(text, request.signal, photo);
      if (request.signal.aborted) return;
      if (result.length) {
        setIngredients(result);
        setText(result.map(i => [i.amount, i.unit && !['piece', 'pieces', 'egg', 'eggs', 'ei', 'eier', 'eigelb'].includes(i.unit.toLowerCase()) ? i.unit : null, i.name].filter(v => v !== null && v !== undefined).join(' ')).join('\n'));
      }
      else setError('noIngredients');
    } catch (e) {
      if (!request.signal.aborted) setError(e instanceof AiError ? e.code : 'otherError');
    } finally {
      if (pending.current === request) {
        pending.current = null;
        if (!request.signal.aborted) setBusy(false);
      }
    }
  };
  useEffect(() => {
    if (!speech.listening && autoExtract.current) {
      autoExtract.current = false;
      if (text.trim() && prefs.token && !speech.failed) void extract();
    }
  }, [speech.listening]);
  const cancel = () => {
    pending.current?.abort();
    pending.current = null;
    setBusy(false);
  };

  if (ingredients && prefs.enabled) return <IngredientReview ingredients={ingredients} onApply={onApply} onLog={onLog} saveDirect={saveDirect} onBack={() => setIngredients(null)} />;
  return (
    <>
      <div class="sheet-body ai-workflow stack">
        <p class="hint">{x.inputHint}</p>
        <div class="field">
          <label class="label" for={id}>{x.input}</label>
          <div class="box ai-text-box">
            <textarea id={id} rows={5} maxLength={MAX_INPUT} value={text} placeholder={x.placeholder}
              disabled={busy || !prefs.enabled} readOnly={speech.listening} onInput={(e) => change(e.currentTarget.value)} />
          </div>
        </div>
        {prefs.enabled && (
          <>
            <div class="stack-s">
              <span class="sr" id={`${id}-speech`}>{x.speechHint}</span>
              {speech.available && <button type="button" class="btn" aria-describedby={`${id}-speech`} disabled={busy} onClick={speech.listening ? () => { autoExtract.current = true; speech.stop(); } : () => { speechBase.current = text; speech.start(); }}>{speech.listening ? x.speechStop : x.speech}</button>}
              {speech.failed && <p class="ai-error" role="alert">{x.speechFailed}</p>}
            </div>
            <div class="ai-photo stack-s">
              <label for={`${id}-photo`}>{x.photo}</label>
              <span class="sr" id={`${id}-photo-hint`}>{x.photoHint}</span>
              <input type="file" id={`${id}-photo`} accept="image/*" aria-describedby={`${id}-photo-hint`}
                disabled={busy || photoBusy} onChange={(e) => {
                  const file = e.currentTarget.files?.[0];
                  e.currentTarget.value = '';
                  if (file) void choosePhoto(file);
                }} />
              {photoBusy && <p role="status">{x.photoLoading}</p>}
              {photoFailed && <p class="ai-error" role="alert">{x.photoError}</p>}
              {photo && (
                <>
                  <img class="ai-photo-preview" src={photo} alt={x.photo} />
                  <button type="button" class="btn quiet" disabled={busy} onClick={() => setPhoto(undefined)}>{x.photoRemove}</button>
                </>
              )}
            </div>
            {!prefs.token && (
              <div class="ai-key-prompt stack-s">
                <p>{prefs.remember ? x.key : x.enterKey}</p>
                <KeySetting key={prefs.provider} />
                <p class="hint">{prefs.remember ? x.rememberHint : x.storage}</p>
              </div>
            )}
            <details class="ai-privacy"><summary>{x.privacyTitle}</summary><p class="hint">{x.privacy}</p><p class="hint">{x.speechHint}</p></details>
          </>
        )}
        {!prefs.enabled && <p role="status">{x.unavailable}</p>}
        {error && <p role="alert" class="ai-error">{x[error]}</p>}
        {busy && <p role="status">{x.working}</p>}
      </div>
      <footer class="sheet-foot ai-workflow-foot">
        <button type="button" class="btn" onClick={busy ? cancel : onBack}>{busy ? t.common.cancel : x.back}</button>
        <button type="button" class="btn primary" disabled={!prefs.enabled || !prefs.token || (!text.trim() && !photo) || busy || photoBusy || speech.listening}
          onClick={() => void extract()}>{x.send(providers[prefs.provider].name)}</button>
      </footer>
    </>
  );
}

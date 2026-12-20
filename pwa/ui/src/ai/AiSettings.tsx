import { useId, useState } from 'preact/hooks';
import { Icon } from '../components/Icon';
import { Select, TextField } from '../components/Fields';
import { t } from '../strings';
import { aiPreferences, canRemember, providers, setAiPreferences, validModel, type AiPreferences, type Provider } from './preferences';
import { aiWords } from './strings';
import '../css/ai.css';

export function AiSettings() {
  const prefs = aiPreferences.use();
  const x = aiWords();
  const [failed, setFailed] = useState(false);
  const save = (changes: Partial<AiPreferences>) => {
    try {
      setAiPreferences(changes);
      setFailed(false);
      return true;
    } catch {
      setFailed(true);
      return false;
    }
  };
  return (
    <details class="set-block settings-group ai-settings" id="set-ai">
      <summary><span class="t-head">{x.title}</span><Icon name="chevron.down" size={18} /></summary>
      <div class="settings-group-body">
      <label class="set-row check">
        <span class="what"><span>{x.enabled}</span><span class="hint">{x.enabledHint}</span></span>
        <input type="checkbox" checked={prefs.enabled} onChange={(e) => save({ enabled: e.currentTarget.checked })} />
      </label>
      {prefs.enabled && (
        <>

          <div class="set-row">
            <span class="what">{x.provider}</span>
            <Select label={x.provider} quietLabel value={prefs.provider} options={(Object.keys(providers) as Provider[]).map((value) => ({ value, label: providers[value].name }))}
              onChange={(provider) => save({ provider })} />
          </div>
          <ModelSetting key={prefs.provider} prefs={prefs} save={save} />
          <div class="set-row wide">
            <KeySetting key={prefs.provider} />
          </div>
          <details class="ai-privacy"><summary>{x.privacyTitle}</summary><p class="hint">{x.privacy}</p><p class="hint">{x.storage}</p></details>
          {canRemember && (
            <label class="set-row check">
              <span class="what"><span>{x.remember}</span><span class="hint">{x.rememberHint}</span></span>
              <input type="checkbox" checked={prefs.remember} onChange={(e) => save({ remember: e.currentTarget.checked })} />
            </label>
          )}
        </>
      )}
      {failed && <p class="ai-error" role="alert">{x.storageFailed}</p>}
      </div>
    </details>
  );
}

function ModelSetting({ prefs, save }: { prefs: AiPreferences; save: (c: Partial<AiPreferences>) => boolean }) {
  const x = aiWords();
  const presets: readonly string[] = providers[prefs.provider].models;
  const [custom, setCustom] = useState(false);
  const [model, setModel] = useState(prefs.model);
  const [error, setError] = useState(false);
  const options = [...new Set([...presets, prefs.model])].map((value) => ({ value, label: value }));
  return (
    <div class="set-row">
      <div class="what"><span>{x.model}</span><span class="hint">{x.modelHint}</span></div>
      <div class="stack-s">
        <Select label={x.model} quietLabel value={custom ? 'custom' : prefs.model}
          options={[...options, { value: 'custom', label: x.customModel }]}
          onChange={(value) => {
            setError(false);
            if (value === 'custom') {
              setModel(prefs.model);
              setCustom(true);
            } else if (save({ model: value })) setCustom(false);
          }} />
        {custom && (
          <>
            <TextField label={x.modelId} value={model} maxLength={120} onChange={(v) => { setModel(v); setError(false); }} error={error && x.invalidModel} />
            <button type="button" class="btn" onClick={() => {
              const value = model.trim();
              if (!validModel(prefs.provider, value) || (prefs.token && value.includes(prefs.token))) setError(true);
              else if (save({ model: value })) setCustom(false);
            }}>{t.common.save}</button>
          </>
        )}
      </div>
    </div>
  );
}

/** Re-enter a session key in Settings or directly from the extraction sheet. */
export function KeySetting() {
  const prefs = aiPreferences.use();
  const x = aiWords();
  const id = useId();
  const [key, setKey] = useState('');
  const [error, setError] = useState('');
  const save = (token: string) => {
    try {
      setAiPreferences({ token });
      setKey('');
      setError('');
    } catch {
      setError('storageFailed');
    }
  };
  const submit = () => {
    const token = key.trim();
    if (!token || !/^[!-~]+$/.test(token) || prefs.model.includes(token)) return setError('invalidKey');
    save(token);
  };
  return (
    <div class="ai-key stack-s">
      <div class="field">
        <label class="label" for={id}>{x.key}</label>
        <div class="box">
          <input id={id} type="password" autocomplete="off" autoCapitalize="none" spellcheck={false} maxLength={4096}
            value={key} onInput={(e) => { setKey(e.currentTarget.value); setError(''); }}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); submit(); } }} />
        </div>
        <p class="hint" role="status">{prefs.token ? x.keySaved : x.keyMissing}</p>
      </div>
      <div class="actions">
        <button type="button" class="btn" disabled={!key.trim()} onClick={submit}>{x.setKey}</button>
        {prefs.token && <button type="button" class="btn quiet" onClick={() => save('')}>{x.removeKey}</button>}
      </div>
      {error && <p class="ai-error" role="alert">{error === 'invalidKey' ? x.invalidKey : x.storageFailed}</p>}
    </div>
  );
}

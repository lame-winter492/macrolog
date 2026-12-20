// Everything on one page, saved as soon as it is changed.
import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { act, done, fail } from '../actions';
import { AiSettings } from '../ai/AiSettings';
import { clearAiPreferences } from '../ai/preferences';
import { applyMotion, motionPref, type MotionPref } from '../anim';
import { api, type MealSlot, type Settings as Prefs } from '../api';
import { NumberField, Select, TextField } from '../components/Fields';
import { Icon } from '../components/Icon';
import { LanguageSelect } from '../components/LanguageSelect';
import { Sheet } from '../components/Sheet';
import { toast } from '../components/Toast';
import { getSettings, infoStore, putSettings, updateSettings, useQuery, useSettings } from '../data';
import { instantDay, instantText, minutesText, parseMinutes } from '../dates';
import { num, numberStyle, setNumberStyle, type NumberStyle } from '../format';
import { helplinesFor } from '../helplines';
import { useRoute } from '../router';
import { nativeMobile, nativeRequest } from '../native-mobile';
import { mealName, t } from '../strings';
import { applyTheme, themePref, type ThemePref } from '../theme';
import { Helplines } from './DayExtras';
import { useImport } from './ImportBackup';

type Changes = Parameters<typeof updateSettings>[0];
const put = (c: Changes) => void updateSettings(c).catch(fail);
const options = <W extends Record<string, string>>(words: W, order: (keyof W & string)[]) => order.map((value) => ({ value, label: words[value] as string }));

export function Settings() {
  const s = useSettings();
  const x = t.settings;
  const route = useRoute();
  const [, redraw] = useState(0);
  // Theme, motion and number format belong to this device, not to the diary.
  const local = (change: () => void) => {
    change();
    putSettings({ ...getSettings() });
    redraw((n) => n + 1);
  };
  useEffect(() => {
    const id = route.split('/')[2];
    if (id) {
      const section = document.getElementById(`set-${id}`);
      if (section instanceof HTMLDetailsElement) section.open = true;
      section?.scrollIntoView();
    }
  }, [route]);

  return (
    <div class="page settings">
      <header class="page-head">
        <h1 class="t-title">{x.title}</h1>
        {nativeMobile && <a class="btn quiet" href="#/"><Icon name="chevron.left" size={14} />{t.nav.today}</a>}
      </header>
      <Block>
        <Row label={x.language}>
          <LanguageSelect quiet />
        </Row>
      </Block>

      <AiSettings />

      <Block title={x.sections.display}>
        <Pick label={x.theme} value={themePref()} options={options(x.themes, ['system', 'light', 'dark'])} onChange={(v: ThemePref) => local(() => applyTheme(v))} />
        <Pick label={x.motion} value={motionPref()} options={options(x.motions, ['on', 'system', 'off'])} onChange={(v: MotionPref) => local(() => applyMotion(v))} />
        <Pick label={x.energy} value={s.energy_unit} options={options({ kcal: 'kcal', kj: 'kJ' }, ['kcal', 'kj'])} onChange={(energy_unit) => put({ energy_unit })} />
        <Pick label={x.weight} value={s.weight_unit} options={options(x.weights, ['kg', 'lb', 'st'])} onChange={(weight_unit) => put({ weight_unit })} />
        <Pick label={x.height} value={s.height_unit} options={options(x.heights, ['cm', 'ft'])} onChange={(height_unit) => put({ height_unit })} />
        <Pick
          label={x.household}
          hint={x.householdHint}
          value={s.household}
          options={options(x.households, ['metric', 'us_recipe', 'us_label', 'au', 'uk'])}
          onChange={(household) => put({ household })}
        />
        <Pick
          label={x.numbers}
          value={numberStyle()}
          options={options({ system: x.numberSystem, comma: '1.234,5', point: '1,234.5' }, ['system', 'comma', 'point'])}
          onChange={(v: NumberStyle) => local(() => setNumberStyle(v))}
        />
        <Pick label={x.weekStart} value={s.week_start} options={options(x.weekStarts, ['monday', 'sunday', 'saturday'])} onChange={(week_start) => put({ week_start })} />
      </Block>

      <Block title={x.sections.see}>
        <Toggle label={x.hideCalories} hint={x.hideCaloriesHint} on={s.hide_calories} set={(hide_calories) => put({ hide_calories })} />
        <Toggle label={x.hideMacros} hint={x.hideMacrosHint} on={s.hide_macros} set={(hide_macros) => put({ hide_macros })} />
        <Toggle label={x.hideWeight} hint={x.hideWeightHint} on={s.hide_weight} set={(hide_weight) => put({ hide_weight })} />
        <Toggle label={x.weighPrompt} hint={x.weighPromptHint} on={s.weigh_in_prompt} set={(weigh_in_prompt) => put({ weigh_in_prompt })} />
      </Block>

      <Block title={x.sections.diary}>
        <Meals />
        <Pick
          label={x.dayStart}
          hint={x.dayStartHint}
          value={s.day_start_min}
          options={[...new Set([0, 60, 120, 180, 240, 300, 360, s.day_start_min])].sort((a, b) => a - b).map((m) => ({ value: m, label: minutesText(m) }))}
          onChange={(day_start_min) => put({ day_start_min })}
        />
        <Toggle label={x.water} on={s.water_enabled} set={(water_enabled) => put({ water_enabled })} />
        {s.water_enabled && (
          <Row label={x.waterGoal}>
            <WaterGoal s={s} />
          </Row>
        )}
        <Pick
          label={x.exerciseShare}
          hint={x.exerciseShareHint}
          value={s.exercise_share_pct}
          options={[...new Set([25, 50, 75, 100, s.exercise_share_pct])].sort((a, b) => a - b).map((n) => ({ value: n, label: `${num(n)}\u00a0%` }))}
          onChange={(exercise_share_pct) => put({ exercise_share_pct })}
        />
      </Block>

      <Block title={x.sections.region}>
        <Pick label={x.region} hint={x.regionHint} value={s.region} options={options(x.regions, ['DE', 'AT', 'CH', 'GB', 'US', 'other'])} onChange={(region) => put({ region })} />
      </Block>

      <Block title={x.sections.online}>
        <Toggle label={x.lookup} hint={x.lookupHint} on={s.online_lookup === true} set={(online_lookup) => put({ online_lookup })} />
      </Block>

      <YourData s={s} />

      <Block title={x.sections.support} id="support">
        <div class="set-text">
          <p>{x.support}</p>
          {helplinesFor(s.region).length ? <Helplines lines={helplinesFor(s.region)} /> : <p class="ink-2">{x.supportNone}</p>}
        </div>
      </Block>

      <About />
    </div>
  );
}

// ---- rows ----

function Block(props: { title?: string; id?: string; children: ComponentChildren }) {
  if (!props.title) return <section class="set-block">{props.children}</section>;
  return (
    <details class="set-block settings-group" id={props.id && `set-${props.id}`}>
      <summary><span class="t-head">{props.title}</span><Icon name="chevron.down" size={18} /></summary>
      <div class="settings-group-body">{props.children}</div>
    </details>
  );
}
/** The control carries its own hidden label; the text beside it is for the eye. */
function Row(props: { label: string; hint?: ComponentChildren; children: ComponentChildren; wide?: boolean }) {
  return (
    <div class={props.wide ? 'set-row wide' : 'set-row'}>
      <div class="what">
        <span>{props.label}</span>
        {props.hint && <span class="hint">{props.hint}</span>}
      </div>
      <div class="ctl">{props.children}</div>
    </div>
  );
}
function Pick<V extends string | number>(props: { label: string; hint?: string; value: V; options: { value: V; label: string }[]; onChange: (v: V) => void }) {
  return (
    <Row label={props.label} hint={props.hint}>
      <Select label={props.label} quietLabel value={props.value} options={props.options} onChange={props.onChange} />
    </Row>
  );
}
function Toggle(props: { label: string; hint?: string; on: boolean; set: (v: boolean) => void }) {
  return (
    <label class="set-row check">
      <span class="what">
        <span>{props.label}</span>
        {props.hint && <span class="hint">{props.hint}</span>}
      </span>
      <input type="checkbox" checked={props.on} onChange={(e) => props.set(e.currentTarget.checked)} />
    </label>
  );
}

function WaterGoal(props: { s: Prefs }) {
  const [ml, setMl] = useState(props.s.water_goal_ml);
  const save = () => ml !== props.s.water_goal_ml && (ml === null || (ml > 0 && ml <= 10_000)) && put({ water_goal_ml: ml });
  return (
    <div onFocusOut={save}>
      <NumberField label={t.settings.waterGoal} quietLabel unit="ml" grouped value={ml} onChange={setMl} min={100} max={10_000} onEnter={save} />
    </div>
  );
}

// ---- meals ----

function Meals() {
  const x = t.settings;
  const saved = useQuery('slots', api.mealSlots).data;
  const [list, setList] = useState<MealSlot[] | null>(null);
  useEffect(() => {
    if (saved) setList(saved);
  }, [saved]);
  if (!list) return null;
  const save = (next: MealSlot[]) => {
    setList(next);
    void act(() => api.saveMealSlots(next));
  };
  const change = (i: number, c: Partial<MealSlot>) => save(list.map((m, n) => (n === i ? { ...m, ...c } : m)));
  const move = (i: number, by: number) => {
    const next = [...list];
    next.splice(i + by, 0, ...next.splice(i, 1));
    save(next);
  };
  return (
    <Row label={x.meals} hint={x.mealsHint} wide>
      <ul class="meal-slots">
        {list.map((m, i) => {
          const name = mealName(m);
          return (
            <li key={m.id || `new${i}`}>
              <SlotName name={name} onSave={(v) => change(i, { name: v, key: null })} />
              <span class="times">
                <Time label={x.mealFrom(name)} value={m.from_min} onSave={(from_min) => change(i, { from_min })} />
                <span class="ink-3">{x.until}</span>
                <Time label={x.mealTo(name)} value={m.to_min} onSave={(to_min) => change(i, { to_min })} />
              </span>
              <span class="order">
                <button type="button" class="ib small" aria-label={x.moveUp(name)} disabled={i === 0} onClick={() => move(i, -1)}>
                  <Icon name="chevron.up" size={14} />
                </button>
                <button type="button" class="ib small" aria-label={x.moveDown(name)} disabled={i === list.length - 1} onClick={() => move(i, 1)}>
                  <Icon name="chevron.down" size={14} />
                </button>
                <button
                  type="button"
                  class="ib small"
                  aria-label={t.common.removeNamed(name)}
                  disabled={list.length === 1}
                  onClick={() => {
                    const before = list;
                    save(list.filter((_, n) => n !== i));
                    toast(t.common.removeNamed(name), () => done(() => api.saveMealSlots(before)));
                  }}
                >
                  <Icon name="xmark" size={13} />
                </button>
              </span>
            </li>
          );
        })}
      </ul>
      {list.length < 10 && (
        <button type="button" class="add-link" onClick={() => save([...list, { id: 0, name: x.newMeal, key: null, from_min: null, to_min: null }])}>
          <Icon name="plus" size={14} />
          {x.addMeal}
        </button>
      )}
    </Row>
  );
}
function SlotName(props: { name: string; onSave: (v: string) => void }) {
  const [text, setText] = useState(props.name);
  useEffect(() => setText(props.name), [props.name]);
  const save = () => {
    const v = text.trim();
    if (!v) setText(props.name);
    else if (v !== props.name) props.onSave(v);
  };
  return (
    <div onFocusOut={save}>
      <TextField label={t.settings.mealName} quietLabel value={text} onChange={setText} maxLength={40} onKeyDown={(e) => e.key === 'Enter' && save()} />
    </div>
  );
}
function Time(props: { label: string; value: number | null; onSave: (v: number | null) => void }) {
  return (
    <span class="box time">
      <input
        type="time"
        aria-label={props.label}
        value={props.value === null ? '' : minutesText(props.value)}
        onChange={(e) => {
          const v = parseMinutes(e.currentTarget.value);
          if (v !== props.value) props.onSave(v);
        }}
      />
    </span>
  );
}

// ---- data ----

const size = (bytes: number) => (bytes >= 1e6 ? `${num(bytes / 1e6, 1)}\u00a0MB` : `${num(Math.max(1, bytes / 1000))}\u00a0kB`);

function YourData(props: { s: Prefs }) {
  const x = t.settings;
  const info = infoStore.use()!;
  const browser = info.storage === 'browser';
  const restore = useImport();
  const [asking, setAsking] = useState(false);
  const save = async (format: 'json' | 'csv') => {
    try {
      const files = await api.exportData(format);
      for (const f of files) {
        if (nativeMobile) {
          await nativeRequest('share', f);
          continue;
        }
        const url = URL.createObjectURL(new Blob([f.content], { type: f.mime }));
        const a = document.createElement('a');
        a.href = url;
        a.download = f.name;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 10_000);
      }
      toast(nativeMobile ? x.exportShared : x.exported(files.length));
    } catch (e) {
      fail(e);
    }
  };
  return (
    <Block title={x.sections.data}>
      <Row label={x.where}>
        <span class="path ink-2">{nativeMobile ? x.whereMobile : browser ? x.whereBrowser : info.db_path}</span>
      </Row>
      <Row label={x.backups} hint={x.backupsHint}>
        {info.backups.length ? (
          <ul class="backups">
            {info.backups.map((b) => (
              <li key={b.name}>
                <span class="path">{b.name}</span>
                <span class="hint">
                  {instantText(b.created_at)}, {size(b.bytes)}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <span class="ink-2">{x.noBackups}</span>
        )}
      </Row>
      <Row label={x.encryption}>
        <span class="ink-2">{browser ? x.encryptionBrowser : x.encryptionFile}</span>
      </Row>
      <Row label={x.consent}>
        <span class="ink-2">
          {props.s.consent_at ? x.consentYes(instantDay(props.s.consent_at)) : x.consentNo}
          {!props.s.consent_at && (
            <a class="text-btn path-after" href="#/consent">
              {t.weight.agree}
            </a>
          )}
        </span>
      </Row>
      <Row label={x.export} hint={x.exportHint}>
        <div class="actions">
          <button type="button" class="btn" onClick={() => void save('json')}>
            JSON
          </button>
          <button type="button" class="btn" onClick={() => void save('csv')}>
            CSV
          </button>
        </div>
      </Row>
      <Row label={x.import} hint={x.importHint}>
        <button type="button" class="btn" onClick={restore.pick}>
          {x.importPick}
        </button>
      </Row>
      <Row label={x.deleteAll} hint={x.deleteHint}>
        <button type="button" class="btn danger" onClick={() => setAsking(true)}>
          {t.common.delete}
        </button>
      </Row>
      {restore.parts}
      <DeleteAll open={asking} onClose={() => setAsking(false)} />
    </Block>
  );
}

function DeleteAll(props: { open: boolean; onClose: () => void }) {
  const x = t.settings;
  const [word, setWord] = useState('');
  const [tried, setTried] = useState(false);
  useEffect(() => {
    setWord('');
    setTried(false);
  }, [props.open]);
  const ok = word.trim().toLocaleUpperCase() === x.deleteWord;
  const run = async () => {
    if (!ok) return setTried(true);
    try {
      await api.deleteAllData();
        clearAiPreferences();
      localStorage.clear();
      // A fresh start, as if the app had never been opened.
      history.replaceState(null, '', location.pathname + location.search);
      location.reload();
    } catch (e) {
      fail(e);
    }
  };
  return (
    <Sheet open={props.open} onClose={props.onClose} kind="ask" label={x.deleteTitle}>
      <h2 class="t-head">{x.deleteTitle}</h2>
      <p>{x.deleteText}</p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void run();
        }}
      >
        <TextField label={x.deleteType} value={word} onChange={setWord} autofocus error={tried && !ok && x.deleteType} />
        <div class="actions end">
          <button type="submit" class="btn danger">
            {x.deleteAll}
          </button>
          <button type="button" class="btn primary" onClick={props.onClose}>
            {t.common.cancel}
          </button>
        </div>
      </form>
    </Sheet>
  );
}

// ---- about ----

function About() {
  const x = t.settings;
  const info = infoStore.use()!;
  const sources = useQuery('sources', api.dataSources).data ?? [];
  return (
    <Block title={x.sections.about} id="about">
      <Row label={x.version}>
        <span class="ink-2">{info.version}</span>
      </Row>
      <div class="set-text">
        <h3>{x.sources}</h3>
        <ul class="sources">
          {sources.map((s) => (
            <li key={s.key}>
              <p>
                <a href={s.url} target="_blank" rel="noreferrer">
                  {s.title}
                </a>
                {s.version && ` ${s.version}`}
                {s.foods !== null && <span class="ink-3">, {x.sourceFoods(num(s.foods))}</span>}
              </p>
              <p class="t-small ink-2">
                {s.citation} {x.licence}:{' '}
                <a href={s.license_url} target="_blank" rel="noreferrer license">
                  {s.license}
                </a>
              </p>
              {s.key === 'bls' && <p class="t-small ink-2">{x.blsChanged}</p>}
            </li>
          ))}
        </ul>
        <p class="t-small ink-2">{x.otherSources}</p>
      </div>
      <div class="set-text">
        <p>{x.medical}</p>
      </div>
    </Block>
  );
}

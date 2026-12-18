// Five short steps from nothing to a target. Everything typed stays in memory until the end, so
// leaving halfway saves nothing.
import { useEffect, useRef, useState } from 'preact/hooks';
import { fail } from '../actions';
import { api } from '../api';
import { CalorieDial } from '../components/CalorieDial';
import { Check, focusInvalid } from '../components/Fields';
import { Icon } from '../components/Icon';
import { LanguageSelect } from '../components/LanguageSelect';
import { useMedia } from '../components/Sheet';
import { Toasts } from '../components/Toast';
import { changed, infoStore, loadBasics, useSettings, useToday } from '../data';
import { energy, energyUnit } from '../format';
import { navigate, useRoute } from '../router';
import { appIcon, nativeMobile } from '../native-mobile';
import { store } from '../store';
import { t } from '../strings';
import { useImport } from './ImportBackup';
import { AboutYou, Ledger, PlanNotes, Split, YourDays, YourGoal, emptyProfile, profileOf, useCalc, useSafeSave, weightOk, type Draft } from './ProfileParts';

// Outside the component: changing the language draws the page anew.
const answers = store<Draft>(emptyProfile());
const agreed = store({ keep: false, lookups: false });

const STEPS = ['keep', 'you', 'days', 'goal', 'target'] as const;

export const Keeps = () => {
  const o = t.onboarding;
  return (
    <div class="stack-s prose">
      <p>{nativeMobile ? o.keepMobile : infoStore.get()?.storage === 'browser' ? o.keepBrowser : o.keepFile}</p>
      <p>{o.why}</p>
      {o.facts.map((f) => (
        <p key={f}>{f}</p>
      ))}
    </div>
  );
};
export const Agree = (props: { value: { keep: boolean; lookups: boolean }; onChange: (v: { keep: boolean; lookups: boolean }) => void; tried: boolean }) => {
  const { value, onChange } = props;
  const o = t.onboarding;
  return (
    <div class="agree">
      <Check checked={value.keep} onChange={(keep) => onChange({ ...value, keep })} label={o.consent} />
      {props.tried && !value.keep && (
        <p class="error-text t-small need" aria-invalid="true" tabIndex={-1}>
          {t.error.field.required}
        </p>
      )}
      <Check checked={value.lookups} onChange={(lookups) => onChange({ ...value, lookups })} label={o.lookups} hint={o.lookupsHint} />
    </div>
  );
};

export default function Onboarding() {
  const route = useRoute();
  const today = useToday();
  useSettings();
  const d = answers.use();
  const agree = agreed.use();
  const o = t.onboarding;
  const asked = Number(route.split('/')[2]) || 1;
  // A link or a reload can't jump past what hasn't been answered.
  const about = profileOf(d, today) && weightOk(d);
  const step = Math.min(asked, !agree.keep ? 1 : !about ? 2 : !d.job ? 3 : 5);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const head = useRef<HTMLHeadingElement>(null);
  const calc = useCalc(d);
  const { save, dialog, refused } = useSafeSave(d.sex);
  const back = useImport(() => navigate('/', true));
  const wide = useMedia('(min-width: 900px)');
  const set = (c: Partial<Draft>) => answers.set({ ...answers.get(), ...c });

  const was = useRef(step);
  useEffect(() => {
    if (was.current === step) return;
    was.current = step;
    setTried(false);
    window.scrollTo(0, 0);
    head.current?.focus({ preventScroll: true });
  }, [step]);

  const go = (n: number) => navigate(`/welcome/${n}`);
  const keep = async () => {
    await api.giveConsent();
    if (agree.lookups) await api.setSettings({ online_lookup: true });
  };
  const leave = async () => {
    await loadBasics();
    answers.set(emptyProfile());
    changed();
    navigate('/', true);
  };
  const skip = async () => {
    try {
      await keep();
      await leave();
    } catch (e) {
      fail(e);
    }
  };
  const next = async () => {
    const blocked = calc?.calc.warnings.some((w) => w.code === 'under_13' || (step === 4 && w.code === 'goal_weight_too_low'));
    const ok = step === 1 ? agree.keep : step === 2 ? about && !blocked : step === 3 ? d.job : !blocked;
    if (!ok || form.current?.querySelector('[aria-invalid="true"]')) {
      setTried(true);
      requestAnimationFrame(() => focusInvalid(form.current));
      return;
    }
    if (step < 5) return go(step + 1);
    if (!calc || busy) return;
    setBusy(true);
    await save(async (confirm) => {
      await keep();
      return api.savePlan({ profile: calc.profile, weight_kg: calc.weight_kg, confirm });
    }, leave);
    setBusy(false);
  };

  const c = calc?.calc;
  const part = { d, set, tried, calc };
  const notes = c && <PlanNotes warnings={refused.length ? refused : c.warnings} />;
  return (
    <div class="welcome">
      <main>
        <header class="welcome-head">
          <span class="brand">
            <img src={appIcon()} alt="" width="24" height="24" />
            <span>Macrolog</span>
          </span>
          <LanguageSelect quiet />
        </header>
        <form
          ref={form}
          onSubmit={(e) => {
            e.preventDefault();
            void next();
          }}
        >
          <div class="progress">
            <span class="threads" aria-hidden="true">
              {STEPS.map((s, i) => (
                <i key={s} class={i < step ? 'on' : undefined} />
              ))}
            </span>
            <span class="t-small ink-3">{o.of(step, 5)}</span>
          </div>
          <h1 class="t-title" ref={head} tabIndex={-1}>
            {o.steps[STEPS[step - 1]]}
          </h1>
          <div class="stack welcome-body" key={step}>
            {step === 1 && (
              <>
                <Keeps />
                <Agree value={agree} onChange={agreed.set} tried={tried} />
                <p>
                  <button type="button" class="text-btn" onClick={back.pick}>
                    {o.import}
                  </button>
                </p>
              </>
            )}
            {step === 2 && (
              <>
                <p class="ink-2">{o.youIntro}</p>
                <AboutYou {...part} />
              </>
            )}
            {step === 3 && (
              <>
                <p class="ink-2">{o.daysIntro}</p>
                <YourDays {...part} />
              </>
            )}
            {step === 4 && (
              <>
                <p class="ink-2">{o.goalIntro}</p>
                <YourGoal {...part} />
                {notes}
              </>
            )}
            {step === 5 && c && (
              <>
                <div class={wide ? undefined : 'target-top'}>
                  {!wide && <ExampleDial target={c.target_kcal} width={112} />}
                  <div class="figure">
                    <div class="t-day">{energy(c.target_kcal)}</div>
                    <p class="t-large ink-2">{t.plan.aDay(energyUnit())}</p>
                  </div>
                </div>
                <Split of={c} />
                {notes}
                <section>
                  <h2 class="t-head">{t.plan.how}</h2>
                  <Ledger calc={c} profile={calc.profile} />
                </section>
              </>
            )}
          </div>
          <footer class="welcome-foot">
            {step > 1 && (
              <button type="button" class="btn" onClick={() => go(step - 1)}>
                <Icon name="chevron.left" size={14} />
                {t.common.back}
              </button>
            )}
            <button type="submit" class="btn primary" disabled={busy}>
              {step === 5 ? o.start : t.common.continue}
            </button>
            {step > 1 && (
              <button type="button" class="btn quiet skip-it" onClick={() => void skip()}>
                {o.skip}
              </button>
            )}
          </footer>
        </form>
      </main>
      {wide && (
        <aside>
          <TallDial target={step > 1 && c && !c.warnings.some((w) => w.code === 'under_13') ? c.target_kcal : null} />
        </aside>
      )}
      {dialog}
      {back.parts}
      <Toasts />
    </div>
  );
}

// A sample day illustrates the calorie dial before anything is logged.
function ExampleDial(props: { target: number | null; width: number }) {
  const goal = props.target ?? 1980;
  const eaten = 1337;
  return (
    <div class="dial-frame" style={{ maxWidth: `${props.width}px` }} role="img" aria-label={t.onboarding.loomEmpty}>
      <CalorieDial eaten={eaten} goal={goal} />
      {props.width > 200 && (
        <div class="dial-center" aria-hidden="true">
          <b class="dial-number">{energy(Math.abs(goal - eaten))}</b>
          <span>{goal >= eaten ? t.today.left(energyUnit()) : t.today.over(energyUnit())}</span>
        </div>
      )}
    </div>
  );
}

function TallDial(props: { target: number | null }) {
  return (
    <figure class="loom">
      <ExampleDial target={props.target} width={320} />
      <figcaption class="t-small ink-3">
        {t.onboarding.loomEmpty}
        {props.target !== null && <>. {t.onboarding.loomMark}</>}
      </figcaption>
    </figure>
  );
}

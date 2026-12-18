// One page for people whose diary came from an older version, and for saying yes later on.
import { useRef, useState } from 'preact/hooks';
import { fail } from '../actions';
import { api } from '../api';
import { focusInvalid } from '../components/Fields';
import { LanguageSelect } from '../components/LanguageSelect';
import { Toasts } from '../components/Toast';
import { changed, infoStore, loadBasics } from '../data';
import { navigate } from '../router';
import { appIcon } from '../native-mobile';
import { t } from '../strings';
import { declined } from '../ui';
import { Agree, Keeps } from './Onboarding';

export default function Consent() {
  const info = infoStore.use()!;
  const [agree, setAgree] = useState({ keep: false, lookups: false });
  const [tried, setTried] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const u = t.upgrade;
  const yes = async () => {
    if (!agree.keep) {
      setTried(true);
      requestAnimationFrame(() => focusInvalid(form.current));
      return;
    }
    try {
      await api.giveConsent();
      declined.set(false);
      if (agree.lookups) await api.setSettings({ online_lookup: true });
      await loadBasics();
      changed();
      navigate(info.needs_consent ? '/' : '/plan', true);
    } catch (e) {
      fail(e);
    }
  };
  const backup = info.backups[0];
  const folder = info.db_path?.replace(/[^\\/]*$/, '') ?? '';
  return (
    <div class="welcome alone">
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
            void yes();
          }}
        >
          <h1 class="t-title">{t.onboarding.steps.keep}</h1>
          <div class="stack welcome-body">
            {info.needs_consent && (
              <div class="note stack-s">
                <p>{u.came}</p>
                {backup && <p class="ink-2 path">{info.storage === 'browser' ? u.backupBrowser : u.backup(folder + backup.name)}</p>}
              </div>
            )}
            <Keeps />
            <Agree value={agree} onChange={setAgree} tried={tried} />
          </div>
          <footer class="welcome-foot">
            <button type="submit" class="btn primary">
              {t.common.continue}
            </button>
            <button
              type="button"
              class="btn quiet"
              onClick={() => {
                declined.set(true);
                navigate('/', true);
              }}
            >
              {u.decline}
            </button>
          </footer>
          <p class="hint below">{u.declineHint}</p>
        </form>
      </main>
      <Toasts />
    </div>
  );
}

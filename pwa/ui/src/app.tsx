import type { ComponentChildren } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { ApiError } from './api';
import { EASE, reducedMotion, useReducedMotion } from './anim';
import { Icon } from './components/Icon';
import { Menu } from './components/Menu';
import { Sheet, SheetHead, modals, usePhone } from './components/Sheet';
import type { IconName } from './components/web-icons';
import { ErrorState } from './components/States';
import { Toasts } from './components/Toast';
import { asApiError, changed, infoStore, loadBasics, useSettings } from './data';
import { closeTop, navigate, overlayCount, useRoute } from './router';
import { t, useLanguage } from './strings';
import { appIcon, mobileWindow, nativeMobile, nativeNotice } from './native-mobile';
import { adding, declined, foodForm, mealForm, recipeForm, showKeys } from './ui';
import { AddPanel } from './views/Add';
import { EntryDetail } from './views/EntryDetail';
import { FoodForm } from './views/FoodForm';
import { Foods } from './views/Foods';
import { MealForm } from './views/MealForm';
import { Settings } from './views/Settings';
import { Today } from './views/Today';

// Parts that aren't needed for the first screen load on first use.
const loaded = new Map<string, unknown>();
type View<P> = (props: P) => ComponentChildren;
function Later<P extends object>(props: { name: string; load: () => Promise<{ default: View<P> }>; with: P }) {
  const [, bump] = useState(0);
  const V = loaded.get(props.name) as View<P> | undefined;
  useEffect(() => {
    if (loaded.has(props.name)) return;
    let live = true;
    void props.load().then((m) => {
      loaded.set(props.name, m.default);
      if (live) bump((n) => n + 1);
    });
    return () => {
      live = false;
    };
  }, [props.name]);
  return V ? <V {...props.with} /> : null;
}
const load = {
  trends: () => import('./views/Trends'),
  plan: () => import('./views/Plan'),
  recipe: () => import('./views/RecipeForm'),
  onboarding: () => import('./views/Onboarding'),
  consent: () => import('./views/Consent'),
};

type Section = 'today' | 'trends' | 'foods' | 'plan' | 'settings';
type NavItem = { id: Section; href: string; icon: IconName };
const NAV: NavItem[] = [
  { id: 'today', href: '#/', icon: 'list.bullet.rectangle.portrait' },
  { id: 'trends', href: '#/trends/intake', icon: 'chart.line.uptrend.xyaxis' },
  { id: 'foods', href: '#/foods', icon: 'fork.knife' },
  { id: 'plan', href: '#/plan', icon: 'target' },
];
const SETTINGS_TAB: NavItem = { id: 'settings', href: '#/settings', icon: 'gearshape' };
const MOBILE_TABS = [...NAV, SETTINGS_TAB];
const sectionOf = (route: string): Section => {
  const first = route.split('/')[1];
  if (first === 'trends' || first === 'plan' || first === 'settings') return first;
  if (first === 'foods' || first === 'recipes' || first === 'meals') return 'foods';
  return 'today';
};

export function App() {
  const lang = useLanguage();
  const info = infoStore.use();
  const [error, setError] = useState<ApiError | null>(null);
  const start = () => {
    setError(null);
    loadBasics().catch((e: unknown) => setError(asApiError(e)));
  };
  useEffect(start, []);
  // Names of table foods come from the engine in the chosen language.
  const before = useRef(lang);
  useEffect(() => {
    if (before.current !== lang) changed();
    before.current = lang;
  }, [lang]);
  if (error)
    return (
      <div class="page lone">
        <ErrorState error={error} retry={start} />
      </div>
    );
  return info ? <Gate key={lang} /> : null;
}

function Gate() {
  const info = infoStore.use()!;
  const route = useRoute();
  const diaryOnly = declined.use();
  if (info.needs_onboarding || route.startsWith('/welcome')) return <Later name="onboarding" load={load.onboarding} with={{}} />;
  if ((info.needs_consent && !diaryOnly) || route === '/consent') return <Later name="consent" load={load.consent} with={{}} />;
  return <Shell route={route} />;
}

const typing = (e: Event) => {
  const el = e.target as HTMLElement;
  return (
    el.isContentEditable || (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) && !/^(radio|checkbox|button)$/.test((el as HTMLInputElement).type))
  );
};

/** Keep the current mobile page on screen while the first visit loads a split view. */
function useReadyRoute(requested: string, phone: boolean) {
  const previous = useRef(requested);
  const failed = useRef<string | null>(null);
  const [, refresh] = useState(0);
  const section = sectionOf(requested);
  const start = section === 'trends' || section === 'plan' ? load[section] : null;
  const waiting = phone && previous.current !== requested && failed.current !== requested && !!start && !loaded.has(section);
  const route = waiting ? previous.current : requested;
  useLayoutEffect(() => { previous.current = route; }, [route]);
  useEffect(() => {
    if (!waiting || !start) return;
    let live = true;
    void start().then(
      (m) => { loaded.set(section, m.default); },
      () => { if (live) failed.current = requested; },
    ).finally(() => { if (live) refresh((n) => n + 1); });
    return () => { live = false; };
  }, [waiting, section, requested, start]);
  return route;
}

function Shell(props: { route: string }) {
  const phone = usePhone();
  const route = useReadyRoute(props.route, phone);
  useSettings(); // a changed unit or hidden number redraws the whole page
  const section = sectionOf(route);
  const main = useRef<HTMLElement>(null);
  const tabSeat = useRef<HTMLSpanElement>(null);
  const previousTab = useRef(section);
  const openModals = modals.use();
  const lastRoute = useRef(route);
  const reduce = useReducedMotion();

  useLayoutEffect(() => {
    const from = lastRoute.current;
    lastRoute.current = route;
    const page = main.current?.querySelector<HTMLElement>(':scope > .page');
    if (!phone || from === route || !page || reduce) return;
    const fromSection = sectionOf(from);
    // Keep fixed headers anchored to the viewport. Only drill-downs slide.
    const foodDepth = (path: string) => path.startsWith('/foods/') || path.startsWith('/meals/') ? 1 : 0;
    const push = fromSection === 'foods' && section === 'foods' ? foodDepth(route) - foodDepth(from) : 0;
    if (!push && fromSection === section) return;
    const entry = page.animate(push
      ? [{ opacity: .8, transform: `translateX(${push * 16}px)` }, { opacity: 1, transform: 'none' }]
      : [{ opacity: .78 }, { opacity: 1 }],
      { duration: push ? 260 : 180, easing: EASE });
    return () => entry.cancel();
  }, [route, section, phone, reduce]);

  useLayoutEffect(() => {
    const from = previousTab.current;
    previousTab.current = section;
    if (!__PWA__ || !phone || reduce || from === section || from === 'today') return;
    const pulse = tabSeat.current?.animate([
      { transform: 'scale(1)' }, { transform: 'scale(1.13, .94)', offset: .46 }, { transform: 'scale(1)' },
    ], { duration: 230, easing: EASE });
    return () => pulse?.cancel();
  }, [phone, section, reduce]);

  useEffect(() => {
    if (!nativeMobile) return;
    const publish = () => nativeNotice('navigation', {
      section, visible: openModals.length === 0,
      dark: document.documentElement.dataset.theme === 'dark',
      reduceMotion: reducedMotion(),
      labels: { today: t.nav.today, trends: t.nav.trends,
        foods: t.nav.foods, plan: t.nav.plan, settings: t.nav.settings },
    });
    publish();
    const observer = new MutationObserver(publish);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'lang', 'class'] });
    mobileWindow.macrologNativeNavigate = (path) => {
      if (path === 'top') window.scrollTo({ top: 0, behavior: reducedMotion() ? 'instant' : 'smooth' });
      else if (['/', '/trends/intake', '/foods', '/plan', '/settings'].includes(path)) navigate(path);
    };
    return () => {
      observer.disconnect();
      mobileWindow.macrologNativeNavigate = undefined;
    };
  }, [section, openModals.length]);

  // Keep the native tab bar mounted while the selected section changes.
  useEffect(() => () => nativeNotice('navigation', null), []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (document.querySelector(':popover-open') || !overlayCount()) return;
        e.preventDefault();
        closeTop();
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey || typing(e) || modals.get().length) return;
      if (e.key === '/' || e.key.toLowerCase() === 'a') {
        e.preventDefault();
        adding.set({});
      } else if (e.key.toLowerCase() === 't') navigate('/');
      else if (e.key === '?') showKeys.set(true);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // A new page starts at its top for the keyboard too.
  const first = useRef(true);
  useEffect(() => {
    if (!first.current) main.current?.focus({ preventScroll: true });
    first.current = false;
  }, [section]);

  return (
    <div class="app">
      <a
        class="btn primary skip"
        href="#main"
        onClick={(e) => {
          e.preventDefault();
          main.current?.focus();
        }}
      >
        {t.nav.skip}
      </a>
      <nav class="rail" aria-label={t.nav.label}>
        <a class="brand" href="#/">
          <img src={appIcon()} alt="" width="24" height="24" />
          <span>Macrolog</span>
        </a>
        <button type="button" class="btn primary add" aria-keyshortcuts="a" onClick={() => adding.set({})}>
          <Icon name="plus" size={16} />
          <span class="tag">{t.nav.add}</span>
        </button>
        <ul>
          {NAV.map((n) => (
            <li key={n.id}>
              <a href={n.href} aria-current={section === n.id ? 'page' : undefined}>
                <Icon name={n.icon} />
                <span class="tag">{t.nav[n.id]}</span>
              </a>
            </li>
          ))}
        </ul>
        <ul class="last">
          <li>
            <a href="#/settings" aria-current={section === 'settings' ? 'page' : undefined}>
              <Icon name="gearshape" />
              <span class="tag">{t.nav.settings}</span>
            </a>
          </li>
        </ul>
      </nav>

      <main ref={main} id="main" tabIndex={-1}>
        {section === 'today' && <Today route={route} menu={
          <Menu label={t.nav.label} items={MOBILE_TABS.map(({ id, icon, href }) => ({
            label: t.nav[id], icon, onSelect: () => navigate(href.slice(1)),
          }))} />
        } />}
        {section === 'foods' && <Foods route={route} />}
        {section === 'settings' && <Settings />}
        {section === 'trends' && <Later key="trends" name="trends" load={load.trends} with={{ route }} />}
        {section === 'plan' && <Later key="plan" name="plan" load={load.plan} with={{ route }} />}
      </main>

      {!nativeMobile && section !== 'today' && <nav class="bar" aria-label={t.nav.label} hidden={openModals.length > 0}
        style={__PWA__ ? { '--nav-index': MOBILE_TABS.findIndex((tab) => tab.id === section) } : undefined}>
        {__PWA__ && <span class="bar-seat-track" aria-hidden="true"><span ref={tabSeat} class="bar-seat" /></span>}
        {MOBILE_TABS.map((n) => <BarLink key={n.id} n={n} on={section === n.id} />)}
      </nav>}

      <AddPanel />
      <EntryDetail />
      <Forms />
      <KeysHelp />
      {!openModals.length && <Toasts />}
    </div>
  );
}

function BarLink(props: { n: (typeof NAV)[number]; on: boolean }) {
  return (
    <a href={props.n.href} aria-label={t.nav[props.n.id]} aria-current={props.on ? 'page' : undefined}>
      <Icon name={props.n.icon} size={24} />
      <span>{t.nav[props.n.id]}</span>
    </a>
  );
}

/** Food, recipe and meal forms can be opened from several places, so they live here. */
function Forms() {
  const recipe = recipeForm.use();
  const [used, setUsed] = useState(false);
  useEffect(() => {
    if (recipe) setUsed(true);
  }, [recipe]);
  return (
    <>
      {(used || recipe) && <Later name="recipe" load={load.recipe} with={{ request: recipe, onClose: () => recipeForm.set(null) }} />}
      <MealForm request={mealForm.use()} onClose={() => mealForm.set(null)} />
      <FoodForm request={foodForm.use()} onClose={() => foodForm.set(null)} />
    </>
  );
}

function KeysHelp() {
  const open = showKeys.use();
  const phone = usePhone();
  const close = () => showKeys.set(false);
  const list = (
    <ul class="keys-list">
      {t.keys.rows.map(([keys, what]) => (
        <li key={keys}>
          <span class="k">
            {keys.split(' ').map((k) => (
              <kbd key={k}>{k}</kbd>
            ))}
          </span>
          <span>{what}</span>
        </li>
      ))}
    </ul>
  );
  return (
    <Sheet open={open} onClose={close} kind={phone ? 'sheet' : 'ask'} label={t.keys.title}>
      {phone ? (
        <>
          <SheetHead title={t.keys.title} onClose={close} />
          <div class="sheet-body">{list}</div>
        </>
      ) : (
        <>
          <h2 class="t-head">{t.keys.title}</h2>
          {list}
          <div class="actions">
            <button type="button" class="btn" onClick={close}>
              {t.common.close}
            </button>
          </div>
        </>
      )}
    </Sheet>
  );
}

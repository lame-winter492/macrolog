import { render, type JSX } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { applyMotion } from './anim';
import { api, type Info } from './api';
import '@fontsource-variable/inter';
import './styles.css';
import { FoodsIcon, GoalsIcon, HistoryIcon, LogIcon } from './components/icons';
import { today } from './util';
import { Foods } from './views/Foods';
import { Goals } from './views/Goals';
import { History } from './views/History';
import { Today } from './views/Today';

type Tab = 'today' | 'foods' | 'history' | 'goals';
const TABS: { id: Tab; label: string; icon: () => JSX.Element }[] = [
  { id: 'today', label: 'Log', icon: () => <LogIcon /> },
  { id: 'foods', label: 'Foods', icon: () => <FoodsIcon /> },
  { id: 'history', label: 'History', icon: () => <HistoryIcon /> },
  { id: 'goals', label: 'Goals', icon: () => <GoalsIcon /> },
];

function App() {
  const [tab, setTab] = useState<Tab>('today');
  const [date, setDate] = useState(today());
  const [info, setInfo] = useState<Info | null>(null);
  const nav = useRef<HTMLElement>(null);
  const [pill, setPill] = useState<{ x: number; y: number; w: number; h: number } | null>(null);

  // The highlight behind the active tab slides to whichever tab is selected.
  useLayoutEffect(() => {
    const measure = () => {
      const el = nav.current?.querySelector<HTMLElement>('.tab.on');
      if (el) setPill({ x: el.offsetLeft, y: el.offsetTop, w: el.offsetWidth, h: el.offsetHeight });
    };
    measure();
    const ro = new ResizeObserver(measure);
    if (nav.current) ro.observe(nav.current);
    return () => ro.disconnect();
  }, [tab]);

  useEffect(() => {
    api.info().then((i) => {
      setInfo(i);
      document.title = i.app_name;
    }, () => {});
  }, []);

  return (
    <div class="app">
      <header class="topbar">
        <div class="brand">
          <img src="/icon.svg" alt="" width="26" height="26" />
          <span>{info?.app_name}</span>
        </div>
        <nav class="tabs" ref={nav}>
          {pill && (
            <span
              class="tab-pill"
              aria-hidden="true"
              style={{ transform: `translate(${pill.x}px, ${pill.y}px)`, width: `${pill.w}px`, height: `${pill.h}px` }}
            />
          )}
          {TABS.map((t) => (
            <button class={tab === t.id ? 'tab on' : 'tab'} onClick={() => setTab(t.id)} aria-current={tab === t.id ? 'page' : undefined}>
              {t.icon()}
              <span>{t.label}</span>
            </button>
          ))}
        </nav>
      </header>
      <main class="content page" key={tab}>
        {tab === 'today' && <Today date={date} setDate={setDate} />}
        {tab === 'foods' && <Foods />}
        {tab === 'history' && (
          <History
            openDay={(d) => {
              setDate(d);
              setTab('today');
            }}
          />
        )}
        {tab === 'goals' && <Goals info={info} />}
      </main>
    </div>
  );
}

applyMotion();
render(<App />, document.getElementById('app')!);

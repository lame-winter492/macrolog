import { render, type ComponentChildren, type JSX } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { applyMotion } from './anim';
import { api, type Info } from './api';
import '@fontsource-variable/inter';
import './styles.css';
import { glassPref, glassSupported, startGlass } from './glass';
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

/**
 * Hosts the page inside a drawable canvas so liquid-rust can refract it. Calls `onFail`
 * if WebGPU can't start, and the app falls back to a plain page.
 */
function GlassPage(props: { onFail: () => void; children: ComponentChildren }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const page = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let stop: (() => void) | undefined;
    let gone = false;
    startGlass(canvas.current!, page.current!).then(
      (s) => (gone ? s() : (stop = s)),
      (e) => {
        console.warn('Glass unavailable:', e);
        if (!gone) props.onFail();
      },
    );
    return () => {
      gone = true;
      stop?.();
    };
  }, []);
  return (
    <canvas ref={canvas} class="glass-host" {...{ content: 'drawable' }}>
      <div ref={page} class="glass-page" {...{ drawable: '' }}>
        {props.children}
      </div>
    </canvas>
  );
}

function App() {
  const [glass, setGlass] = useState(() => glassSupported() && glassPref() === 'on');
  const [tab, setTab] = useState<Tab>('today');
  useLayoutEffect(() => {
    document.documentElement.classList.toggle('with-glass', glass);
  }, [glass]);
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
        <div class="brand" data-glass="" data-glass-press="off">
          <img src={`${import.meta.env.BASE_URL}icon.svg`} alt="" width="26" height="26" />
          <span>{info?.app_name}</span>
        </div>
        <nav class="tabs" ref={nav} data-glass="">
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
      <Page glass={glass} onFail={() => setGlass(false)}>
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
      </Page>
    </div>
  );
}

function Page(props: { glass: boolean; onFail: () => void; children: ComponentChildren }) {
  return props.glass ? <GlassPage onFail={props.onFail}>{props.children}</GlassPage> : <>{props.children}</>;
}

applyMotion();
render(<App />, document.getElementById('app')!);

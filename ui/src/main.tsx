import { render, type JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';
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
        <nav class="tabs">
          {TABS.map((t) => (
            <button class={tab === t.id ? 'tab on' : 'tab'} onClick={() => setTab(t.id)} aria-current={tab === t.id ? 'page' : undefined}>
              {t.icon()}
              <span>{t.label}</span>
            </button>
          ))}
        </nav>
      </header>
      <main class="content">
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

render(<App />, document.getElementById('app')!);

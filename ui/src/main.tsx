import { render } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { api, type Info } from './api';
import './styles.css';
import { today } from './util';
import { Foods } from './views/Foods';
import { Goals } from './views/Goals';
import { History } from './views/History';
import { Today } from './views/Today';

type Tab = 'today' | 'foods' | 'history' | 'goals';
const TABS: { id: Tab; label: string }[] = [
  { id: 'today', label: 'Log' },
  { id: 'foods', label: 'Foods' },
  { id: 'history', label: 'History' },
  { id: 'goals', label: 'Goals' },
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
              {t.label}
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

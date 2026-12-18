import { render } from 'preact';
import '@fontsource-variable/archivo/wdth.css';
import './css/base.css';
import './css/cloth.css';
import './css/shell.css';
import './css/today.css';
import './css/add.css';
import './css/foods.css';
import './css/trends.css';
import './css/plan.css';
import './css/settings.css';
import './css/mobile.css';
import { applyMotion, watchSystemMotion } from './anim';
import { App } from './app';
import { watchUndoKey } from './components/Toast';
import { watchToday } from './data';
import { startPwa } from './pwa';
import { startRouter } from './router';
import { applyLanguage } from './strings';
import { applyTheme, watchSystemTheme } from './theme';

async function start() {
  // Fixtures for single screens: only in `npm run dev`, with ?mock=normal and the like.
  const mock = import.meta.env.DEV ? new URLSearchParams(location.search).get('mock') : null;
  if (import.meta.env.DEV && mock !== null) (await import('./dev/fixtures')).useFixtures(mock || 'normal');

  applyTheme();
  watchSystemTheme();
  applyMotion();
  watchSystemMotion();
  await applyLanguage();
  startRouter();
  watchUndoKey();
  watchToday();
  render(<App />, document.getElementById('app')!);
}
startPwa();
void start();

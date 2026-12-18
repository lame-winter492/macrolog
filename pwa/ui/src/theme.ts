// Light or dark, per device. index.html sets the first value before anything is drawn.
export type ThemePref = 'system' | 'light' | 'dark';
const KEY = 'theme';
const dark = () => window.matchMedia('(prefers-color-scheme: dark)');

export function themePref(): ThemePref {
  const v = localStorage.getItem(KEY);
  return v === 'light' || v === 'dark' ? v : 'system';
}
export function applyTheme(pref: ThemePref = themePref()) {
  localStorage.setItem(KEY, pref);
  const t = pref === 'system' ? (dark().matches ? 'dark' : 'light') : pref;
  document.documentElement.dataset.theme = t;
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', t === 'dark' ? '#17181A' : '#F5F5F4');
}
export function watchSystemTheme() {
  dark().addEventListener('change', () => applyTheme());
}

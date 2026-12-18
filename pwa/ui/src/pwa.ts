import { nativeMobile } from './native-mobile';
import { fitMobileViewport } from './mobile-viewport';

export function inMobileUI(): boolean {
  return nativeMobile || (__PWA__ && matchMedia('(max-width: 899px)').matches);
}

export function startPwa() {
  if (!__PWA__) return;
  fitMobileViewport();
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`, {
      scope: import.meta.env.BASE_URL,
      updateViaCache: 'none',
    }).catch((error: unknown) => console.warn('Macrolog offline setup did not complete:', error));
  });
}

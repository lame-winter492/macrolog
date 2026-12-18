import { fitMobileViewport } from './mobile-viewport';

/** The bridge is only present in the bundled React Native app. */
type MobileWindow = Window & {
  ReactNativeWebView?: { postMessage(message: string): void };
  macrologNativeReply?: (id: number, reply: { ok?: unknown; error?: string }) => void;
  macrologNativeNavigate?: (path: string) => void;
  macrologEmbeddedAssets?: Record<string, string>;
};
export const mobileWindow = window as MobileWindow;
export const nativeMobile = __NATIVE_MOBILE__ && !!mobileWindow.ReactNativeWebView;
export const appIcon = () => mobileWindow.macrologEmbeddedAssets?.['icon.svg'] ?? `${import.meta.env.BASE_URL}icon.svg`;
let sequence = 0;
const pending = new Map<number, {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: number;
}>();

if (nativeMobile) {
  document.documentElement.classList.add('native-mobile');
  fitMobileViewport();
  const preventOutsideEditor = (event: Event) => {
    if (!(event.target instanceof Element) || !event.target.closest('input, textarea, [contenteditable="true"]')) {
      event.preventDefault();
    }
  };
  document.addEventListener('selectstart', preventOutsideEditor);
  document.addEventListener('contextmenu', preventOutsideEditor);
  mobileWindow.macrologNativeReply = (id, reply) => {
    const p = pending.get(id);
    if (!p) return;
    pending.delete(id);
    window.clearTimeout(p.timer);
    if (reply.error) p.reject(new Error(reply.error));
    else p.resolve(reply.ok);
  };
}

export function nativeNotice(type: string, value: unknown) {
  if (nativeMobile) mobileWindow.ReactNativeWebView!.postMessage(JSON.stringify({ type, value }));
}

export function nativeRequest<T>(action: string, value?: unknown): Promise<T> {
  if (!nativeMobile) return Promise.reject(new Error('Native app is unavailable'));
  return new Promise((resolve, reject) => {
    const id = ++sequence;
    const timer = window.setTimeout(() => {
      pending.delete(id);
      reject(new Error('Native app did not respond'));
    }, action === 'share' ? 120_000 : 20_000);
    pending.set(id, { resolve: (v) => resolve(v as T), reject, timer });
    nativeNotice('request', { id, action, value });
  });
}

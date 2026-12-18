// Hash routes, and the history entries of open panels, sheets and dialogs.
//
// Each open overlay owns one history entry, so the phone's back button closes it. Overlays close
// at once; history is brought in line right after. Closing one and opening another in the same
// moment therefore leaves history untouched.
import { useEffect, useRef } from 'preact/hooks';
import { store } from './store';

const path = () => location.hash.replace(/^#/, '') || '/';
const route = store(path());
export const useRoute = () => route.use();
export const currentRoute = () => route.get();

interface Overlay {
  close: () => void;
  /** Returns true to stay open (and ask first). */
  guard?: () => boolean;
}
const stack: Overlay[] = [];
let depth = 0; // history entries that belong to overlays
let timer = 0;
/** The page on screen when it changed under an open overlay: the entry below still has the old one. */
let moved: string | null = null;

const stateDepth = () => (history.state as { depth?: number } | null)?.depth ?? 0;

function settle() {
  clearTimeout(timer);
  timer = window.setTimeout(() => {
    if (stack.length > depth) {
      while (depth < stack.length) history.pushState({ depth: ++depth }, '');
    } else if (stack.length < depth) {
      history.go(stack.length - depth);
      depth = stack.length;
    }
  }, 0);
}

/** Gives `open` overlays a place in the history. `onClose` runs for back, Escape and navigation. */
export function useOverlay(open: boolean, onClose: () => void, guard?: () => boolean) {
  const close = useRef(onClose);
  const g = useRef(guard);
  close.current = onClose;
  g.current = guard;
  useEffect(() => {
    if (!open) return;
    const o: Overlay = { close: () => close.current(), guard: () => g.current?.() ?? false };
    stack.push(o);
    settle();
    return () => {
      const i = stack.indexOf(o);
      if (i >= 0) stack.splice(i, 1);
      settle();
    };
  }, [open]);
}
export const overlayCount = () => stack.length;
export function closeTop() {
  const top = stack[stack.length - 1];
  if (top && !top.guard?.()) top.close();
}

/** Changes the page below whatever is open, such as the day while the add panel is docked. */
export function swap(to: string) {
  if (to === path()) return;
  history.replaceState(history.state, '', `#${to}`);
  if (depth > 0) moved = to;
  route.set(path());
}

/** Opens a page. Anything that floats is closed first, and its history entry is reused. */
export function navigate(to: string, replace = false) {
  if (stack.some((o) => o.guard?.())) return;
  const over = depth > 0;
  for (const o of stack.splice(0).reverse()) o.close();
  if (to === path() && !over) return;
  if (over || replace) {
    history.replaceState(null, '', `#${to}`);
    depth = 0;
    moved = null;
  } else {
    history.pushState(null, '', `#${to}`);
  }
  route.set(path());
  window.scrollTo(0, 0);
}

export function startRouter() {
  // A reload keeps the history entry of an overlay that is gone.
  if (stateDepth() > 0) history.replaceState(null, '');
  window.addEventListener('popstate', () => {
    depth = stateDepth();
    while (stack.length > depth) {
      const top = stack[stack.length - 1];
      if (top.guard?.()) break;
      stack.pop();
      top.close();
    }
    if (moved !== null && depth === 0) {
      history.replaceState(null, '', `#${moved}`);
      moved = null;
    }
    route.set(path());
    settle();
  });
  document.addEventListener('click', (e) => {
    if (e.defaultPrevented || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    const a = (e.target as Element | null)?.closest?.('a[href^="#/"]');
    if (!a) return;
    e.preventDefault();
    navigate(a.getAttribute('href')!.slice(1));
  });
}

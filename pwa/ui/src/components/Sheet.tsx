// Panels, sheets and dialogs, all on the native <dialog>: the browser keeps focus inside and
// makes the page behind inert.
import type { ComponentChildren } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { EASE, reducedMotion } from '../anim';
import { nativeMobile } from '../native-mobile';
import { closeTop, useOverlay } from '../router';
import { store } from '../store';
import { t } from '../strings';
import { Icon } from './Icon';
import { revealed } from './figures';
import { Toasts } from './Toast';

/** Open modal dialogs, innermost last. Toasts show inside the top one, where they can be reached. */
export const modals = store<symbol[]>([]);

export function useMedia(query: string) {
  const [on, setOn] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const m = window.matchMedia(query);
    const f = () => setOn(m.matches);
    f();
    m.addEventListener('change', f);
    return () => m.removeEventListener('change', f);
  }, [query]);
  return on;
}
export const usePhone = () => useMedia('(max-width: 899px)');

interface Props {
  open: boolean;
  onClose: () => void;
  label: string;
  /** 'dock' floats beside the page on wide windows without blocking it. */
  kind?: 'sheet' | 'form' | 'broad' | 'dock' | 'ask';
  /** Keep the add-food sheet in the WKWebView top layer until its exit finishes. */
  foodPanel?: boolean;
  /** Returns true to stay open, for example to ask about unsaved input first. */
  guard?: () => boolean;
  children: ComponentChildren;
}

export function Sheet(props: Props) {
  const [mounted, setMounted] = useState(props.open);
  const kept = useRef(props.children);
  if (props.open) kept.current = props.children;
  useLayoutEffect(() => {
    if (props.open) setMounted(true);
    else revealed.set(false);
  }, [props.open]);
  useOverlay(props.open, props.onClose, props.guard);
  if (!mounted && !props.open) return null;
  return (
    <Frame {...props} gone={() => setMounted(false)}>
      {kept.current}
    </Frame>
  );
}

function Frame(props: Props & { gone: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const focusAnchor = useRef<HTMLDivElement>(null);
  const wide = useMedia('(min-width: 1100px)');
  const free = props.kind === 'dock' && wide;
  const { open } = props;
  const phone = usePhone();
  const touchSheet = nativeMobile || (__PWA__ && phone);
  const keepDuringExit = touchSheet && props.foodPanel && !wide;
  const presented = open || keepDuringExit;
  const me = useRef(Symbol());
  const all = modals.use();

  useLayoutEffect(() => {
    const d = ref.current!;
    if (!presented) return;
    if (free) d.show();
    else {
      d.showModal();
      // Focus the fixed shell, not the translating panel. Otherwise the WebView
      // scrolls its dialog to make the off-screen autofocus target visible.
      focusAnchor.current?.focus({ preventScroll: true });
      modals.set([...modals.get(), me.current]);
    }
    return () => {
      d.close();
      modals.set(modals.get().filter((x) => x !== me.current));
    };
  }, [presented, free]);

  useLayoutEffect(() => {
    if (open) {
      body.current?.style.removeProperty('transform');
      body.current?.style.removeProperty('--sheet-pull');
      return;
    }
    const timer = setTimeout(props.gone, reducedMotion() ? 0 : 200);
    return () => clearTimeout(timer);
  }, [open]);

  // Sheets on a phone can be pulled down by their handle.
  const drag = useRef<{ y: number; at: number } | null>(null);
  const settlePull = (el: HTMLDivElement) => {
    if (ref.current?.classList.contains('leaving')) return;
    if (!reducedMotion() && el.style.transform) {
      el.animate([{ transform: el.style.transform }, { transform: 'none' }], { duration: 300, easing: EASE });
    }
    el.style.removeProperty('transform');
    el.style.removeProperty('--sheet-pull');
  };
  const pull = {
    onPointerDown: (e: PointerEvent) => {
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      drag.current = { y: e.clientY, at: performance.now() };
    },
    onPointerMove: (e: PointerEvent) => {
      if (drag.current && body.current) {
        const offset = Math.max(0, e.clientY - drag.current.y);
        body.current.style.transform = `translateY(${offset}px)`;
        body.current.style.setProperty('--sheet-pull', `${offset}px`);
      }
    },
    onPointerUp: (e: PointerEvent) => {
      const d = drag.current;
      drag.current = null;
      if (!d || !body.current) return;
      const by = e.clientY - d.y;
      const speed = by / Math.max(1, performance.now() - d.at);
      const el = body.current;
      if (by > 160 || (by > 24 && speed > 0.6)) {
        closeTop();
        requestAnimationFrame(() => settlePull(el));
      } else settlePull(el);
    },
    onPointerCancel: () => {
      drag.current = null;
      if (body.current) settlePull(body.current);
    },
  };

  const ask = props.kind === 'ask';
  const top = !free && all[all.length - 1] === me.current;
  return (
    <dialog
      ref={ref}
      class={`overlay${free ? ' dock' : ''}${ask ? ' ask' : ''}${props.foodPanel ? ' food-panel' : ''}${open ? '' : ' leaving'}`}
      aria-label={props.label}
      onCancel={(e) => {
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        closeTop();
      }}
    >
      {touchSheet && !free && <div ref={focusAnchor} class="dialog-focus-anchor" tabIndex={-1} autofocus />}
      {!free && <div class="scrim" onClick={() => closeTop()} />}
      {ask ? (
        <div class="ask-box">{props.children}</div>
      ) : (
        <div class={`sheet ${props.kind ?? 'sheet'}`} ref={body}>
          <div class="handle" aria-hidden="true" {...pull} />
          {props.children}
        </div>
      )}
      {top && <Toasts />}
    </dialog>
  );
}

/** Title row of a panel or sheet. */
export function SheetHead(props: { title?: string; onBack?: () => void; onClose: () => void; children?: ComponentChildren }) {
  return (
    <header class={props.onBack ? 'sheet-head with-back' : 'sheet-head'}>
      {props.onBack && (
        <button type="button" class="ib" aria-label={t.common.back} onClick={props.onBack}>
          <Icon name="chevron.left" size={16} />
        </button>
      )}
      {props.title && <h2 class="t-head">{props.title}</h2>}
      {props.children}
      <button type="button" class="ib" aria-label={t.common.close} onClick={props.onClose}>
        <Icon name="xmark" size={16} />
      </button>
    </header>
  );
}

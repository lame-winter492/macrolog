import { Close } from './icons';
import type { ComponentChildren } from 'preact';
import { createPortal } from 'preact/compat';
import { useEffect, useLayoutEffect, useRef } from 'preact/hooks';

export function Modal(props: { title: string; onClose: () => void; children: ComponentChildren; wide?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  // Preact doesn't apply autoFocus to elements added after page load, so do it here.
  useLayoutEffect(() => {
    const el = box.current;
    if (el && !el.contains(document.activeElement)) el.querySelector<HTMLElement>('[autofocus]')?.focus();
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && props.onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [props.onClose]);

  // Rendered on <body>, above the page canvas when glass is on.
  return createPortal(
    <div class="overlay" onMouseDown={(e) => e.target === e.currentTarget && props.onClose()}>
      <div ref={box} class={props.wide ? 'modal wide' : 'modal'} role="dialog" aria-modal="true" aria-label={props.title}>
        <header class="modal-head">
          <h2>{props.title}</h2>
          <button class="icon-btn" onClick={props.onClose} aria-label="Close">
            <Close size={16} />
          </button>
        </header>
        <div class="modal-body">{props.children}</div>
      </div>
    </div>,
    document.body,
  );
}

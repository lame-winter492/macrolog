// One message at the bottom, with one action. A new one replaces the old one.
import { useEffect, useRef } from 'preact/hooks';
import { store } from '../store';
import { t } from '../strings';

interface Toast {
  id: number;
  text: string;
  undo?: () => Promise<unknown> | void;
  bad?: boolean;
}
const current = store<Toast | null>(null);
let nextId = 0;
let timer = 0;
let typedSince = false;

const arm = () => {
  clearTimeout(timer);
  timer = window.setTimeout(() => current.set(null), 6000);
};
export function toast(text: string, undo?: Toast['undo']) {
  typedSince = false;
  current.set({ id: ++nextId, text, undo });
  arm();
}
export function toastError(text: string) {
  current.set({ id: ++nextId, text, bad: true });
  arm();
}
async function runUndo() {
  const it = current.get();
  if (!it?.undo) return;
  current.set(null);
  await it.undo();
}

/** Ctrl+Z does what the button does, unless something was typed since: then it belongs to the field. */
export function watchUndoKey() {
  document.addEventListener('input', () => (typedSince = true), true);
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z' && current.get()?.undo && !typedSince) {
      e.preventDefault();
      void runUndo();
    }
  });
}

export function Toasts() {
  const it = current.use();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const hold = () => clearTimeout(timer);
    el.addEventListener('pointerenter', hold);
    el.addEventListener('focusin', hold);
    el.addEventListener('pointerleave', arm);
    el.addEventListener('focusout', arm);
  }, [it?.id]);
  return (
    <div class="toasts" role="status">
      {it && (
        <div class="toast" key={it.id} ref={ref}>
          <span>{it.text}</span>
          {it.undo && (
            <button type="button" onClick={() => void runUndo()}>
              {t.common.undo}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

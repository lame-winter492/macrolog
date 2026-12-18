// The menu behind "…". Everything else that lets you choose is a native <select>.
import { useId, useRef, useState } from 'preact/hooks';
import { Icon } from './Icon';
import type { IconName } from './web-icons';

export type MenuItem = { label: string; icon?: IconName; danger?: boolean; onSelect: () => void } | 'rule';

/** Puts a popover next to its button, above it when there is no room below. */
export function place(anchor: HTMLElement, pop: HTMLElement) {
  const r = anchor.getBoundingClientRect();
  pop.style.visibility = 'hidden';
  delete pop.dataset.placed;
  requestAnimationFrame(() => {
    if (!pop.matches(':popover-open')) return;
    const { offsetWidth: w, offsetHeight: h } = pop;
    const vw = document.documentElement.clientWidth;
    const vh = window.innerHeight;
    const right = r.left + w > vw - 8;
    const x = Math.max(8, right ? Math.min(r.right, vw - 8) - w : r.left);
    const below = r.bottom + 4 + h <= vh - 8;
    const y = below ? r.bottom + 4 : Math.max(8, r.top - 4 - h);
    pop.style.left = `${Math.round(x)}px`;
    pop.style.top = `${Math.round(y)}px`;
    const originX = Math.max(8, Math.min(w - 8, r.left + r.width / 2 - x));
    pop.style.setProperty('--pop-anchor-x', originX + 'px');
    pop.style.setProperty('--pop-anchor-y', below ? 'top' : 'bottom');
    pop.style.setProperty('--pop-travel', below ? '-5px' : '5px');
    pop.style.visibility = '';
    pop.dataset.placed = '';
  });
}

export function Menu(props: { label: string; items: MenuItem[]; small?: boolean }) {
  const button = useRef<HTMLButtonElement>(null);
  const popId = useId();
  const pop = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const focusAt = (i: number) => {
    const all = [...pop.current!.querySelectorAll<HTMLElement>('[role=menuitem]')];
    all[(i + all.length) % all.length]?.focus({ preventScroll: true });
  };
  const index = () => [...pop.current!.querySelectorAll('[role=menuitem]')].indexOf(document.activeElement!);
  return (
    <>
      <button
        ref={button}
        type="button"
        class={props.small ? 'ib small' : 'ib'}
        aria-label={props.label}
        aria-haspopup="menu"
        aria-expanded={open}
        popovertarget={popId}
      >
        <Icon name="ellipsis" />
      </button>
      <div
        id={popId}
        ref={pop}
        class="menu"
        role="menu"
        popover="auto"
        aria-label={props.label}
        onBeforeToggle={(e) => {
          if ((e as unknown as ToggleEvent).newState !== 'open') return;
          setOpen(true);
          place(button.current!, pop.current!);
        }}
        onToggle={(e) => {
          const on = (e as unknown as ToggleEvent).newState === 'open';
          setOpen(on);
          if (on) requestAnimationFrame(() => focusAt(0));
        }}
        onKeyDown={(e) => {
          const to = { ArrowDown: index() + 1, ArrowUp: index() - 1, Home: 0, End: -1 }[e.key];
          if (to !== undefined) {
            e.preventDefault();
            e.stopPropagation();
            focusAt(to);
          } else if (e.key === 'Tab') pop.current!.hidePopover();
        }}
      >
        {open &&
          props.items.map((it, i) =>
            it === 'rule' ? (
              <hr key={i} />
            ) : (
              <button
                key={i}
                type="button"
                role="menuitem"
                tabIndex={-1}
                class={it.danger ? 'danger' : undefined}
                onClick={() => {
                  pop.current!.hidePopover();
                  button.current?.focus({ preventScroll: true });
                  it.onSelect();
                }}
              >
                {it.icon && <Icon name={it.icon} size={16} />}
                {it.label}
              </button>
            ),
          )}
      </div>
    </>
  );
}

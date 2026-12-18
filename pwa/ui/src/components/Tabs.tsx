import { useLayoutEffect, useRef } from 'preact/hooks';

/** Words with an ink underline that slides. With `href` they are links, otherwise a tab list. */
export function Tabs<V extends string>(props: {
  label: string;
  value: V;
  items: { value: V; label: string; href?: string }[];
  onChange?: (v: V) => void;
  class?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const line = useRef<HTMLElement>(null);
  const links = props.items.some((i) => i.href);
  useLayoutEffect(() => {
    const box = ref.current!;
    let first = true;
    const put = () => {
      const on = box.querySelector<HTMLElement>('.on');
      if (!on || !line.current) return;
      if (first) line.current.style.transition = line.current.style.transform ? '' : 'none';
      line.current.style.transform = `translateX(${on.offsetLeft}px) scaleX(${on.offsetWidth / 100})`;
      first = false;
    };
    put();
    on();
    function on() {
      const el = box.querySelector<HTMLElement>('.on');
      if (el && box.scrollWidth > box.clientWidth) box.scrollLeft = el.offsetLeft - 24;
    }
    const ro = new ResizeObserver(put);
    ro.observe(box);
    return () => ro.disconnect();
  }, [props.value, props.items.map((i) => i.label).join()]);
  return (
    <div class={props.class ? `tabs ${props.class}` : 'tabs'} ref={ref} role={links ? undefined : 'tablist'} aria-label={props.label}>
      {props.items.map((i) => {
        const on = i.value === props.value;
        const text = (
          <span class="grow" data-text={i.label}>
            {i.label}
          </span>
        );
        return i.href ? (
          <a key={i.value} href={i.href} class={on ? 'on' : undefined} aria-current={on ? 'page' : undefined}>
            {text}
          </a>
        ) : (
          <button
            key={i.value}
            type="button"
            role="tab"
            class={on ? 'on' : undefined}
            aria-selected={on}
            tabIndex={on ? 0 : -1}
            onClick={() => props.onChange?.(i.value)}
            onKeyDown={(e) => {
              const by = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
              if (!by) return;
              e.preventDefault();
              e.stopPropagation();
              const n = props.items.length;
              const next = (props.items.findIndex((x) => x.value === props.value) + by + n) % n;
              props.onChange?.(props.items[next].value);
              (ref.current!.querySelectorAll('[role=tab]')[next] as HTMLElement).focus();
            }}
          >
            {text}
          </button>
        );
      })}
      <i class="line" ref={line} aria-hidden="true" />
    </div>
  );
}

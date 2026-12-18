// The cloth: everything you log weaves one more band into the day. Height is energy, width is
// where that energy came from, bare threads are what is left. Geometry is in weave.ts.
import type { ComponentChildren } from 'preact';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { EASE, reducedMotion } from '../anim';
import type { EnergyShare } from '../api';
import { store } from '../store';
import { t } from '../strings';
import { hatch, heroDomain, snapper, stripes, threads, weave, type Band, type Stripe, type Woven } from './weave';

const dprStore = store(window.devicePixelRatio || 1);
(function watch() {
  const q = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
  q.addEventListener('change', () => {
    dprStore.set(window.devicePixelRatio || 1);
    watch();
  }, { once: true });
})();
export const useDpr = () => dprStore.use();

/** Width of an element in CSS pixels, followed as it changes. 0 until measured. */
export function useWidth<E extends HTMLElement>() {
  const ref = useRef<E>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setWidth(Math.floor(el.getBoundingClientRect().width));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width] as const;
}

/** Vertical lines as filled rectangles in one path, so they sit exactly on device pixels. */
const lines = (xs: number[], y: number, h: number, dpr: number) => {
  const w = Math.max(1, Math.round(dpr)) / dpr;
  return xs.map((x) => `M${x} ${y}h${w}v${h}h${-w}z`).join('');
};

/** Bare threads: an even grid with one thread on each edge, none crowding the last. */
const warpOf = (width: number, step: number, dpr: number) => [
  ...threads(0, width - step / 2, step, dpr),
  width - Math.max(1, Math.round(dpr)) / dpr,
];

function Hatch(props: { x: number; y: number; w: number; h: number; step?: number; class?: string }) {
  return (
    <svg x={props.x} y={props.y} width={props.w} height={props.h} class={props.class}>
      <path class="hatch" d={hatch(props.w, props.h, props.step ?? 7)} />
    </svg>
  );
}

function StripeShape(props: { s: Stripe; y: number; h: number; dpr: number; thread?: boolean; step?: number }) {
  const { s, y, h, dpr } = props;
  const letter = t.macro.short[s.part];
  return (
    <>
      {s.part === 'unknown' ? (
        <Hatch x={s.x} y={y} w={s.w} h={h} step={props.step} />
      ) : (
        <rect class={`part ${s.part}`} x={s.x} y={y} width={s.w} height={h} />
      )}
      {props.thread && s.part !== 'unknown' && <path class="thread" d={lines(threads(s.x, s.x + s.w, 5, dpr), y, h, dpr)} />}
      {props.thread && h >= 14 && s.w >= 14 && (
        <text class="letter" x={s.x + 4} y={y + 12}>
          {letter}
        </text>
      )}
    </>
  );
}

interface Seen {
  y: number;
  h: number;
  w: Woven;
}
interface Ghost extends Seen {
  id: number;
  how: 'unweave' | 'fade';
}
let ghostId = 0;

/** The hero. `epoch` names the day: a new one lets the old cloth go and weaves the next. */
export function Cloth(props: {
  width: number;
  height: number;
  bands: Band[];
  target: number | null;
  epoch: string;
  label: string;
  /** Energy at the bottom edge. Left out: room for the target, or for a usual day. */
  domain?: number;
  markLabel?: ComponentChildren;
  active?: string | null;
  onActive?: (key: string | null) => void;
  onOpen?: (key: string) => void;
  tip?: (index: number) => ComponentChildren;
}) {
  const { width, height, bands, target, epoch } = props;
  const dpr = useDpr();
  const snap = snapper(dpr);
  const eaten = bands.reduce((s, b) => s + b.kcal, 0);
  const domain = props.domain ?? heroDomain(eaten, target);
  const woven = useMemo(
    () => weave(bands, { width, height, domain, dpr, gap: 2, mealGap: 6, stripeGap: 2, least: 3 }),
    [bands, width, height, domain, dpr],
  );
  const markY = target && target > 0 ? Math.min(snap((target / domain) * height), height - 2) : null;

  const root = useRef<SVGSVGElement>(null);
  const seen = useRef<{ epoch: string; size: string; markY: number | null; map: Map<string, Seen> } | null>(null);
  const [ghosts, setGhosts] = useState<Ghost[]>([]);
  const [hover, setHover] = useState<string | null>(null);

  useLayoutEffect(() => {
    const before = seen.current;
    const size = `${width}x${height}@${dpr}`;
    const now = new Map<string, Seen>(woven.map((w) => [w.key, { y: w.y, h: w.h, w }]));
    seen.current = { epoch, size, markY, map: now };
    if (reducedMotion()) return;
    const sameDay = before?.epoch === epoch;
    if (sameDay && before.size !== size) return; // a resize isn't an event
    const el = (key: string) => root.current?.querySelector<SVGGElement>(`.band[data-key="${CSS.escape(key)}"]`);

    if (before) {
      const gone = [...before.map].filter(([key]) => !sameDay || !now.has(key));
      if (gone.length)
        setGhosts((g) => [...g, ...gone.map(([, s]) => ({ ...s, id: ++ghostId, how: sameDay ? ('unweave' as const) : ('fade' as const) }))]);
    }
    const fresh = woven.filter((w) => !sameDay || !before.map.has(w.key));
    const step = Math.min(8, fresh.length) / Math.max(1, fresh.length);
    fresh.forEach((w, i) => {
      el(w.key)?.animate([{ transform: `translateY(${w.y}px) scaleX(0)` }, { transform: `translateY(${w.y}px) scaleX(1)` }], {
        duration: 420,
        delay: (before && !sameDay ? 80 : 0) + Math.floor(i * step) * 40,
        easing: EASE,
        fill: 'backwards',
      });
    });
    if (!sameDay) return;
    for (const w of woven) {
      const old = before.map.get(w.key);
      const g = el(w.key);
      if (!old || !g) continue;
      let { y, h } = old;
      const running = g.getAnimations();
      if (running.length) {
        const m = new DOMMatrixReadOnly(getComputedStyle(g).transform);
        y = m.m42;
        h = old.h * m.m22;
        running.forEach((a) => a.cancel());
      }
      if (Math.abs(y - w.y) < 0.01 && Math.abs(h - w.h) < 0.01) continue;
      g.animate([{ transform: `translateY(${y}px) scaleY(${h / w.h})` }, { transform: `translateY(${w.y}px) scaleY(1)` }], {
        duration: 420,
        easing: EASE,
      });
    }
    if (before.markY !== null && markY !== null && before.markY !== markY)
      root.current?.parentElement?.querySelectorAll<HTMLElement>('.mark, .mark-label').forEach((m) =>
        m.animate([{ transform: `translateY(${before.markY! - markY}px)` }, { transform: 'none' }], { duration: 420, easing: EASE }),
      );
  }, [woven, epoch, markY]);

  const at = (e: { clientY: number }) => {
    const y = e.clientY - root.current!.getBoundingClientRect().top;
    const near = woven
      .map((w) => ({ w, d: y < w.y ? w.y - y : y > w.y + w.h ? y - w.y - w.h : 0 }))
      .sort((a, b) => a.d - b.d)[0];
    return near && near.d <= 4 ? near.w.key : null;
  };
  const point = (key: string | null) => {
    if (key === hover) return;
    setHover(key);
    props.onActive?.(key);
  };
  const active = props.active ?? hover;
  const shown = hover !== null ? woven.find((w) => w.key === hover) : undefined;

  return (
    <div class="cloth" style={{ width: `${width}px`, height: `${height}px` }}>
      <svg
        ref={root}
        width={width}
        height={height}
        role="img"
        aria-label={props.label}
        class={props.onOpen ? 'linked' : undefined}
        onPointerMove={props.onActive ? (e) => e.pointerType !== 'touch' && point(at(e)) : undefined}
        onPointerLeave={props.onActive ? () => point(null) : undefined}
        onClick={
          props.onOpen
            ? (e) => {
                const key = at(e);
                if (key !== null) props.onOpen!(key);
              }
            : undefined
        }
      >
        <path class="warp" d={lines(warpOf(width, 10, dpr), 0, height, dpr)} />
        {ghosts.map((g) => (
          <GhostBand key={g.id} ghost={g} dpr={dpr} done={() => setGhosts((all) => all.filter((x) => x.id !== g.id))} />
        ))}
        {woven.map((w) => (
          <g
            key={w.key}
            data-key={w.key}
            class={active !== null && active !== w.key ? 'band dim' : 'band'}
            style={{ transform: `translateY(${w.y}px)` }}
          >
            {w.stripes.map((s) => (
              <StripeShape key={s.part} s={s} y={0} h={w.h} dpr={dpr} thread />
            ))}
          </g>
        ))}
      </svg>
      {markY !== null && (
        <>
          <i class="mark" style={{ top: `${markY}px` }} />
          {props.markLabel && (
            <span class="mark-label" style={{ top: `${markY + 2}px` }}>
              {props.markLabel}
            </span>
          )}
        </>
      )}
      {shown && props.tip && (
        <div class="tip cloth-tip" style={{ bottom: `${height - shown.y + 8}px` }}>
          {props.tip(shown.index)}
        </div>
      )}
    </div>
  );
}

function GhostBand(props: { ghost: Ghost; dpr: number; done: () => void }) {
  const { y, w, how } = props.ghost;
  const ref = useRef<SVGGElement>(null);
  useLayoutEffect(() => {
    const at = `translateY(${y}px)`;
    const a =
      how === 'fade'
        ? ref.current!.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 120, easing: 'ease-out', fill: 'forwards' })
        : ref.current!.animate([{ transform: `${at} scaleX(1)` }, { transform: `${at} scaleX(0)` }], {
            duration: 420,
            easing: EASE,
            fill: 'forwards',
          });
    a.onfinish = props.done;
    return () => a.cancel();
  }, []);
  return (
    <g ref={ref} class="band ghost" style={{ transform: `translateY(${y}px)` }}>
      {w.stripes.map((s) => (
        <StripeShape key={s.part} s={s} y={0} h={w.h} dpr={props.dpr} thread />
      ))}
    </g>
  );
}

/** One day, or one week, at the size of a stamp. Decorative: the button around it carries the words. */
export function MiniCloth(props: {
  width: number;
  height: number;
  bands: Band[];
  domain: number;
  target?: number | null;
  hatched?: boolean;
  bare?: boolean;
}) {
  const { width, height, domain } = props;
  const dpr = useDpr();
  const woven = useMemo(
    () => weave(props.bands, { width, height, domain, dpr, gap: 1, mealGap: 1, stripeGap: 1, least: 1 }),
    [props.bands, width, height, domain, dpr],
  );
  if (width <= 0) return null;
  const mark = props.target && domain > 0 ? snapper(dpr)((props.target / domain) * height) : null;
  const px = Math.max(1, Math.round(dpr)) / dpr;
  return (
    <svg class={props.hatched ? 'mini left-out' : 'mini'} width={width} height={height} aria-hidden="true">
      {!props.bare && <path class="warp" d={lines(warpOf(width, 6, dpr), 0, height, dpr)} />}
      <g class="weft">
        {woven.map((w) => w.stripes.map((s) => <StripeShape key={`${w.key}${s.part}`} s={s} y={w.y} h={w.h} dpr={dpr} step={5} />))}
      </g>
      {props.hatched && <Hatch class="over" x={0} y={0} w={width} h={height} step={5} />}
      {mark !== null && <rect class="mini-mark" x={0} y={Math.min(mark, height - px)} width={width} height={px} />}
    </svg>
  );
}

/** Every food carries one: three stripes, as wide as its protein, carbs and fat. */
export function Swatch(props: { share: EnergyShare; kcal: number; size?: number }) {
  const size = props.size ?? 24;
  const dpr = useDpr();
  if (!(props.kcal > 0)) return <span class="swatch blank" style={{ width: `${size}px`, height: `${size}px` }} aria-hidden="true" />;
  return (
    <svg class="swatch" width={size} height={size} aria-hidden="true">
      {stripes(props.share, size, 1, dpr).map((s) => (
        <StripeShape key={s.part} s={s} y={0} h={size} dpr={dpr} step={5} />
      ))}
    </svg>
  );
}

/** A length of one food's cloth, as wide as its column. `share` null shows the bare warp. */
export function Strip(props: { share: EnergyShare | null; height: number; label?: string }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const dpr = useDpr();
  const list = useMemo(() => (props.share && width ? stripes(props.share, width, 2, dpr) : []), [props.share, width, dpr]);
  const before = useRef<{ width: number; list: Stripe[] }>({ width: 0, list: [] });
  const svg = useRef<SVGSVGElement>(null);
  useEffect(() => {
    const old = before.current;
    before.current = { width, list };
    if (reducedMotion() || !list.length || (old.width && old.width !== width)) return;
    for (const s of list) {
      const g = svg.current?.querySelector<SVGGElement>(`[data-part=${s.part}]`);
      const o = old.list.find((x) => x.part === s.part);
      if (!g || (o && o.x === s.x && o.w === s.w)) continue;
      const from = o ? `translateX(${o.x - (s.x * o.w) / s.w}px) scaleX(${o.w / s.w})` : `translateX(${s.x}px) scaleX(0)`;
      g.animate([{ transform: from }, { transform: 'none' }], { duration: 420, easing: EASE });
    }
  }, [list, width]);
  return (
    <div class="strip" ref={ref} style={{ height: `${props.height}px` }} role={props.label ? 'img' : undefined} aria-label={props.label}>
      {width > 0 && (
        <svg ref={svg} width={width} height={props.height} aria-hidden="true">
          <path class="warp" d={lines(warpOf(width, 10, dpr), 0, props.height, dpr)} />
          {list.map((s) => (
            <g key={s.part} data-part={s.part}>
              <StripeShape s={s} y={0} h={props.height} dpr={dpr} thread />
            </g>
          ))}
        </svg>
      )}
    </div>
  );
}

import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { nativeMobile } from './native-mobile';
import { store } from './store';

export type MotionPref = 'on' | 'system' | 'off';
const KEY = 'motion';

/** Saved per device. Phones follow the system setting by default. */
export function motionPref(): MotionPref {
  const v = localStorage.getItem(KEY);
  return v === 'system' || v === 'off' || v === 'on' ? v : nativeMobile || __PWA__ ? 'system' : 'on';
}

export const reducedMotion = () => {
  const p = motionPref();
  return p === 'off' || (p === 'system' && (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false));
};

// A change while a transition is running must also stop JS animations.
const reduction = store(reducedMotion());
export const useReducedMotion = () => reduction.use();

export function applyMotion(pref: MotionPref = motionPref()) {
  localStorage.setItem(KEY, pref);
  const reduce = reducedMotion();
  document.documentElement.classList.toggle('reduce-motion', reduce);
  reduction.set(reduce);
}

export function watchSystemMotion() {
  window.matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', () => applyMotion());
}

/** The one curve, for CSS and for element.animate(). */
export const EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';
/** Close enough to that curve for counting numbers. */
const easeOut = (p: number) => 1 - Math.pow(1 - p, 4);

/** Follows `target`: starts at it, then glides to new values. */
export function useAnimatedNumber(target: number, duration = 420): number {
  const [value, setValue] = useState(target);
  const current = useRef(target);
  const instant = useReducedMotion() || duration <= 0;

  useLayoutEffect(() => {
    const from = current.current;
    if (from === target) return;
    if (instant) {
      current.current = target;
      setValue(target);
      return;
    }
    const start = performance.now();
    let raf = 0;
    const step = (now: number) => {
      const p = Math.min(Math.max(now - start, 0) / duration, 1);
      const v = p < 1 ? from + (target - from) * easeOut(p) : target;
      current.current = v;
      setValue(v);
      if (p < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [target, duration, instant]);

  return instant ? target : value;
}

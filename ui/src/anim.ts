import { useEffect, useRef, useState } from 'preact/hooks';

export type MotionPref = 'on' | 'system' | 'off';
const KEY = 'motion';

/** Saved per device. Defaults to on: many Windows setups switch system animations off for speed. */
export function motionPref(): MotionPref {
  const v = localStorage.getItem(KEY);
  return v === 'system' || v === 'off' ? v : 'on';
}

export const reducedMotion = () => {
  const p = motionPref();
  return p === 'off' || (p === 'system' && (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false));
};

/** Applies the preference to the page (CSS turns motion off under `html.reduce-motion`). */
export function applyMotion(pref: MotionPref = motionPref()) {
  localStorage.setItem(KEY, pref);
  document.documentElement.classList.toggle('reduce-motion', reducedMotion());
}

const easeOut = (p: number) => 1 - Math.pow(1 - p, 3);

/**
 * Follows `target` smoothly: counts up from 0 on first render and glides to new values after
 * that. Returns the target directly when the system asks for reduced motion.
 */
export function useAnimatedNumber(target: number, duration = 750): number {
  const [value, setValue] = useState(() => (reducedMotion() ? target : 0));
  const current = useRef(value);

  useEffect(() => {
    if (reducedMotion()) {
      current.current = target;
      setValue(target);
      return;
    }
    const from = current.current;
    if (from === target) return;
    const start = performance.now();
    let raf = 0;
    const step = (now: number) => {
      const p = Math.min((now - start) / duration, 1);
      const v = from + (target - from) * easeOut(p);
      current.current = v;
      setValue(v);
      if (p < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [target, duration]);

  return value;
}

/** A number that counts to its value. */
export function Num(props: { value: number; format: (n: number) => string }) {
  return props.format(useAnimatedNumber(props.value));
}

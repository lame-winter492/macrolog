import { useEffect, useState } from 'preact/hooks';

/** A value outside the tree that components can follow. */
export function store<T>(initial: T) {
  let value = initial;
  const subs = new Set<() => void>();
  return {
    get: () => value,
    set(next: T) {
      if (Object.is(next, value)) return;
      value = next;
      for (const s of [...subs]) s();
    },
    subscribe(f: () => void) {
      subs.add(f);
      return () => {
        subs.delete(f);
      };
    },
    use(): T {
      const [, bump] = useState(0);
      useEffect(() => {
        const seen = value;
        const off = this.subscribe(() => bump((n) => n + 1));
        if (!Object.is(seen, value)) bump((n) => n + 1);
        return off;
      }, []);
      return value;
    },
  };
}

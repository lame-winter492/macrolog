// Small line icons, drawn on a 24px grid with a 1.8 stroke.
import type { ComponentChildren } from 'preact';

function Icon(props: { children: ComponentChildren; size?: number }) {
  const s = props.size ?? 20;
  return (
    <svg
      viewBox="0 0 24 24"
      width={s}
      height={s}
      fill="none"
      stroke="currentColor"
      stroke-width="1.8"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      {props.children}
    </svg>
  );
}

type P = { size?: number };

export const Chevron = (p: P) => (
  <Icon size={p.size ?? 16}>
    <path d="M9 6l6 6-6 6" />
  </Icon>
);
export const ChevronLeft = (p: P) => (
  <Icon size={p.size}>
    <path d="M15 6l-6 6 6 6" />
  </Icon>
);
export const Plus = (p: P) => (
  <Icon size={p.size ?? 16}>
    <path d="M12 5v14M5 12h14" />
  </Icon>
);
export const Scan = (p: P) => (
  <Icon size={p.size ?? 18}>
    <path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2M8 9v6M12 9v6M16 9v6" />
  </Icon>
);
export const Flame = (p: P) => (
  <Icon size={p.size}>
    <path d="M12 3c.5 3.2 4.5 5.4 4.5 10a4.5 4.5 0 0 1-9 0c0-2 .9-3.4 2-4.5.2 1.6 1 2.6 2 3 0-3.2-.8-5.8.5-8.5z" />
  </Icon>
);

// Navigation
export const LogIcon = (p: P) => (
  <Icon size={p.size}>
    <rect x="4" y="4" width="16" height="16" rx="4" />
    <path d="M8 9h8M8 13h5" />
  </Icon>
);
export const FoodsIcon = (p: P) => (
  <Icon size={p.size}>
    <path d="M12 7c-1.2-1.4-3.6-1.8-5.2-.4C4.6 8.6 5.2 13.6 7.6 17c1.2 1.7 2.6 2.6 4.4 1.7 1.8.9 3.2 0 4.4-1.7 2.4-3.4 3-8.4.8-10.4-1.6-1.4-4-1-5.2.4z" />
    <path d="M12 7c0-1.6.6-3 2-4" />
  </Icon>
);
export const HistoryIcon = (p: P) => (
  <Icon size={p.size}>
    <path d="M5 20V12M10 20V6M15 20v-9M20 20V9" />
  </Icon>
);
export const GoalsIcon = (p: P) => (
  <Icon size={p.size}>
    <circle cx="12" cy="12" r="8" />
    <circle cx="12" cy="12" r="4" />
    <circle cx="12" cy="12" r="0.6" fill="currentColor" />
  </Icon>
);

// Meals
export const Sunrise = (p: P) => (
  <Icon size={p.size}>
    <path d="M7 16a5 5 0 0 1 10 0M3 20h18M12 4v3M4.9 9.9l1.4 1.4M19.1 9.9l-1.4 1.4" />
  </Icon>
);
export const Sun = (p: P) => (
  <Icon size={p.size}>
    <circle cx="12" cy="12" r="4" />
    <path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M5.6 18.4L7 17M17 7l1.4-1.4" />
  </Icon>
);
export const Moon = (p: P) => (
  <Icon size={p.size}>
    <path d="M19 14.5A7.5 7.5 0 0 1 9.5 5a7.5 7.5 0 1 0 9.5 9.5z" />
  </Icon>
);
export const Snack = (p: P) => (
  <Icon size={p.size}>
    <circle cx="12" cy="12" r="8" />
    <path d="M9 9.5h.01M14.5 8.5h.01M10 14h.01M15 13.5h.01" stroke-width="2.6" />
  </Icon>
);

// Stat strip
export const Target = (p: P) => (
  <Icon size={p.size}>
    <circle cx="12" cy="12" r="8" />
    <path d="M12 8v4l2.5 2.5" />
  </Icon>
);
export const Trend = (p: P) => (
  <Icon size={p.size}>
    <path d="M4 17l5-5 3 3 7-7M14 8h5v5" />
  </Icon>
);
export const ListIcon = (p: P) => (
  <Icon size={p.size}>
    <path d="M9 7h11M9 12h11M9 17h11M4.5 7h.01M4.5 12h.01M4.5 17h.01" stroke-width="2.2" />
  </Icon>
);

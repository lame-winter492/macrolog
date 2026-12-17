// Icons are SF Symbols (Bold), drawn from the paths in sf.ts. Each sits centred in a square frame
// sized like Znak's FramedGeometry (34 units for a 28 pt body), so every symbol has the same
// optical size whatever its own width: a chevron stays narrow, a sun stays round.
import { SF } from './sf';

const BODY_FRAME = 34;

export function Sf(props: { name: keyof typeof SF | string; size?: number; class?: string }) {
  const s = SF[props.name];
  if (!s) return null;
  const side = Math.max(BODY_FRAME, s.w, s.h);
  const px = props.size ?? 20;
  return (
    <svg
      class={props.class}
      viewBox={`${(s.w - side) / 2} ${(s.h - side) / 2} ${side} ${side}`}
      width={px}
      height={px}
      fill="currentColor"
      aria-hidden="true"
    >
      <path d={s.d} />
    </svg>
  );
}

type P = { size?: number };
const icon = (name: string, size = 20) => (p: P) => <Sf name={name} size={p.size ?? size} />;

export const Chevron = icon('chevron.right', 16);
export const ChevronLeft = icon('chevron.left', 16);
export const Plus = icon('plus', 18);
export const Scan = icon('barcode.viewfinder');
export const Flame = icon('flame.fill');
export const LogIcon = icon('list.bullet.rectangle.portrait', 18);
export const FoodsIcon = icon('fork.knife', 18);
export const HistoryIcon = icon('chart.bar.xaxis', 18);
export const GoalsIcon = icon('target', 18);
export const Sunrise = icon('sunrise');
export const Sun = icon('sun.max');
export const Moon = icon('moon');
export const Snack = icon('carrot');
export const Target = icon('scope');
export const Trend = icon('chart.line.uptrend.xyaxis');
export const ListIcon = icon('list.bullet');
export const Close = icon('xmark', 14);
export const CalendarIcon = icon('calendar', 18);

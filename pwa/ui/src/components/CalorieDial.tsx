import { useAnimatedNumber } from '../anim';

const dots = Array.from({ length: 7 }, (_, row) => {
  const radius = 104 + row * 11.5;
  const count = Math.round(2 * Math.PI * radius / 12.6);
  return Array.from({ length: count }, (_, i) => {
    const angle = i / count;
    return {
      angle,
      row,
      x: 190 + radius * Math.sin(2 * Math.PI * angle),
      y: 190 - radius * Math.cos(2 * Math.PI * angle),
    };
  });
}).flat().sort((a, b) => a.angle - b.angle || a.row - b.row);

// Begin the transition just before the seam and reach solid red after 30°.
const FADE_BEFORE_SEAM = 12 / 360;
const FADE_AFTER_SEAM = 30 / 360;
const FADE_LENGTH = FADE_BEFORE_SEAM + FADE_AFTER_SEAM;

export function CalorieDial(props: { eaten: number; goal: number | null }) {
  const progress = useAnimatedNumber(props.goal && props.goal > 0 ? Math.max(0, props.eaten / props.goal) : 0);
  const count = dots.length;
  const filled = progress > 0 ? Math.max(1, Math.round(Math.min(progress, 1) * count)) : 0;
  const overflow = progress > 1 ? Math.max(1, Math.round(Math.min(progress - 1, 1) * count)) : 0;
  return (
    <svg viewBox="0 0 380 380" aria-hidden="true" class="calorie-dial">
      {dots.map((dot, i) => {
        const secondLap = i < overflow;
        const beforeSeam = overflow > 0 && dot.angle >= 1 - FADE_BEFORE_SEAM;
        const transitionAngle = beforeSeam ? dot.angle - 1 : dot.angle;
        const mix = secondLap || beforeSeam
          ? Math.min(1, Math.max(0, (transitionAngle + FADE_BEFORE_SEAM) / FADE_LENGTH)) * 100
          : 0;
        return (
          <circle key={i} cx={dot.x} cy={dot.y}
            r={secondLap ? 3.5 + mix / 100 : i < filled ? 3.5 : 1.5}
            class={i < filled ? 'filled' : 'empty'}
            style={secondLap || beforeSeam ? { fill: mix === 100 ? 'var(--dial-over)' : `color-mix(in oklab, var(--dial-over) ${mix}%, var(--dial-fill))` } : undefined}
          />
        );
      })}
    </svg>
  );
}

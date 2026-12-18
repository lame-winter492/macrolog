// The trend as a line, every weigh-in as a dot, and a thread from each down to the base.
import { useMemo, useState } from 'preact/hooks';
import type { WeightPoint } from '../api';
import { addDays, addMonths, dateText, dayMonthShort, daysBetween, firstOfMonth, monthShort } from '../dates';
import { num, toWeight, weightText, weightUnit } from '../format';
import { t } from '../strings';
import { useDpr, useWidth } from './Cloth';

const STEPS = [0.2, 0.5, 1, 2, 5, 10, 20, 50];

export function WeightChart(props: {
  points: WeightPoint[];
  from: string;
  to: string;
  goal: number | null;
  height: number;
  hidden: boolean;
  today: string;
}) {
  const { points, from, to, height, hidden } = props;
  const [ref, width] = useWidth<HTMLDivElement>();
  const dpr = useDpr();
  const [at, setAt] = useState<number | null>(null);
  const left = hidden ? 0 : 44;
  const top = 12;
  const base = height - 28;
  const right = 8;
  const span = Math.max(1, daysBetween(from, to));
  const x = (d: string) => left + (daysBetween(from, d) / span) * (width - left - right);

  const scale = useMemo(() => {
    const all = points.flatMap((p) => [toWeight(p.kg), toWeight(p.trend_kg)]);
    let lo = Math.min(...all);
    let hi = Math.max(...all);
    const goal = props.goal === null ? null : toWeight(props.goal);
    const room = Math.max(hi - lo, toWeight(1));
    // A goal that is far away would press the line flat; then the words above say it.
    const near = goal !== null && goal > lo - room * 2 && goal < hi + room * 2;
    if (near) {
      lo = Math.min(lo, goal);
      hi = Math.max(hi, goal);
    }
    const pad = Math.max((hi - lo) * 0.1, 0.2);
    lo -= pad;
    hi += pad;
    const step = STEPS.find((s) => Math.floor(hi / s) - Math.ceil(lo / s) + 1 <= 4) ?? 50;
    const lines: number[] = [];
    for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) lines.push(Math.round(v * 10) / 10);
    return { lo, hi, lines, near, step };
  }, [points, props.goal]);
  const y = (shown: number) => top + ((scale.hi - shown) / (scale.hi - scale.lo)) * (base - top);
  const snap = (v: number) => (Math.round(v * dpr) + 0.5) / dpr;

  const ticks = useMemo(() => {
    const list: { d: string; label: string }[] = [];
    if (span <= 45) for (let d = to; daysBetween(from, d) >= 2; d = addDays(d, -7)) list.unshift({ d, label: dayMonthShort(d) });
    else for (let d = addMonths(firstOfMonth(from), 1); d <= to; d = addMonths(d, 1)) list.push({ d, label: monthShort(d) });
    return list;
  }, [from, to]);
  const every = Math.ceil(ticks.length / Math.max(1, Math.floor((width - left) / 56)));

  const line = points.map((p, i) => `${i ? 'L' : 'M'}${x(p.date).toFixed(1)} ${y(toWeight(p.trend_kg)).toFixed(1)}`).join('');
  const last = points.length - 1;
  const p = at === null ? null : points[Math.min(at, last)];
  const words = (q: WeightPoint) =>
    `${dateText(q.date, props.today)}${hidden ? '' : `, ${t.weight.trend} ${weightText(q.trend_kg)}, ${t.weight.weighed} ${weightText(q.kg)}`}`;
  const nearest = (e: PointerEvent) => {
    const px = e.clientX - (e.currentTarget as Element).getBoundingClientRect().left;
    let best = 0;
    points.forEach((q, i) => {
      if (Math.abs(x(q.date) - px) < Math.abs(x(points[best].date) - px)) best = i;
    });
    setAt(best);
  };
  return (
    <div
      ref={ref}
      class="weight-chart"
      style={{ height: `${height}px` }}
      role="slider"
      tabIndex={0}
      aria-label={`${t.weight.chart}. ${t.weight.chartHint}`}
      aria-valuemin={0}
      aria-valuemax={last}
      aria-valuenow={at ?? last}
      aria-valuetext={words(p ?? points[last])}
      onFocus={(e) => e.currentTarget.matches(':focus-visible') && at === null && setAt(last)}
      onBlur={() => setAt(null)}
      onKeyDown={(e) => {
        const by = { ArrowLeft: -1, ArrowRight: 1, Home: -9999, End: 9999 }[e.key];
        if (!by) return;
        e.preventDefault();
        setAt(Math.max(0, Math.min(last, (at ?? last) + by)));
      }}
      onPointerMove={nearest}
      onPointerDown={nearest}
      onPointerLeave={(e) => e.pointerType !== 'touch' && setAt(null)}
    >
      {width > 0 && (
        <svg width={width} height={height} aria-hidden="true">
          {!hidden &&
            scale.lines.map((v, i) => (
              <g key={v}>
                <line class="grid-line" x1={left} x2={width} y1={snap(y(v))} y2={snap(y(v))} />
                <text class="axis" x={0} y={y(v) + 4}>
                  {num(v, scale.step < 1 ? 1 : 0)}
                  {i === scale.lines.length - 1 && ` ${weightUnit()}`}
                </text>
              </g>
            ))}
          {points.map((q) => (
            <line key={q.id} class="thread-line" x1={snap(x(q.date))} x2={snap(x(q.date))} y1={y(toWeight(q.trend_kg))} y2={base} />
          ))}
          <line class="base-line" x1={left} x2={width} y1={snap(base)} y2={snap(base)} />
          {ticks.map((k, i) =>
            (ticks.length - 1 - i) % every === 0 ? (
              <text key={k.d} class="axis" x={Math.max(left, Math.min(width, x(k.d)))} y={height - 6} text-anchor={x(k.d) > width - 24 ? 'end' : 'middle'}>
                {k.label}
              </text>
            ) : null,
          )}
          {props.goal !== null && scale.near && !hidden && (
            <g>
              <line class="goal-line" x1={left} x2={width} y1={snap(y(toWeight(props.goal)))} y2={snap(y(toWeight(props.goal)))} />
              <text class="goal-text" x={width - 2} y={y(toWeight(props.goal)) - 6} text-anchor="end">
                {t.weight.goal(weightText(props.goal))}
              </text>
            </g>
          )}
          {points.map((q) => (
            <circle key={q.id} class="weighed" cx={x(q.date)} cy={y(toWeight(q.kg))} r={2.5} />
          ))}
          {points.length > 1 && <path class="trend-line" d={line} />}
          {p && (
            <g>
              <line class="cross" x1={snap(x(p.date))} x2={snap(x(p.date))} y1={top} y2={base} />
              <circle class="here" cx={x(p.date)} cy={y(toWeight(p.trend_kg))} r={4.5} />
            </g>
          )}
        </svg>
      )}
      {p && !hidden && (
        <div class="tip" style={x(p.date) > width / 2 ? { right: `${width - x(p.date) + 12}px`, top: '8px' } : { left: `${x(p.date) + 12}px`, top: '8px' }}>
          <b>{dateText(p.date, props.today)}</b>
          {t.weight.trend} {weightText(p.trend_kg)}
          <br />
          {t.weight.weighed} {weightText(p.kg)}
        </div>
      )}
    </div>
  );
}

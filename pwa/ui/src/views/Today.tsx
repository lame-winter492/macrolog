import type { ComponentChildren, RefObject } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { reducedMotion, useAnimatedNumber } from '../anim';
import { api, type Day, type DayRow, type DiaryDate } from '../api';
import { CalorieDial } from '../components/CalorieDial';
import { CalendarButton } from '../components/Fields';
import { energyFig, macroLine, useHidden } from '../components/figures';
import { Icon } from '../components/Icon';
import { modals, usePhone } from '../components/Sheet';
import { ErrorState, Loading } from '../components/States';
import { useQuery, useSettings, useToday } from '../data';
import { addDays, dayMonthShort, dayNumber, daysBetween, dateText, weekOf, weekday, weekdayLetter, weekdayShort } from '../dates';
import { energy, energyText, energyUnit, gramsTotal, num, toEnergy } from '../format';
import { nativeMobile, nativeNotice } from '../native-mobile';
import { swap } from '../router';
import { t } from '../strings';
import { adding, viewedDay } from '../ui';
import { DayExtras, Notices, useDayNotice } from './DayExtras';
import { Diary } from './Diary';

export const dayPath = (d: DiaryDate, today: DiaryDate) => (d === today ? '/' : `/day/${d}`);
/** Within this much the day counts as on target. */
const CLOSE_KCAL = 5;

export function Today(props: { route: string; menu: ComponentChildren }) {
  const today = useToday();
  const settings = useSettings();
  const asked = /^\/day\/(\d{4}-\d{2}-\d{2})$/.exec(props.route)?.[1];
  const date = asked ?? today;
  const phone = usePhone();
  const day = useQuery(`day:${date}`, () => api.day(date));
  const week = useMemo(() => weekOf(date, settings.week_start), [date, settings.week_start]);
  const rows = useQuery(`history:${week[0]}:${week[6]}`, () => api.history(week[0], week[6]));
  const go = (d: DiaryDate) => swap(dayPath(d, today));

  useEffect(() => {
    viewedDay.set(date);
    return () => viewedDay.set(null);
  }, [date]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented || modals.get().length) return;
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      if ((e.target as HTMLElement).closest('input, select, textarea, [popover], dialog')) return;
      e.preventDefault();
      go(addDays(date, e.key === 'ArrowLeft' ? -1 : 1));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [date, today]);

  const figure = useRef<HTMLDivElement>(null);
  const passed = useScrolledPast(figure, phone && !!day.data, day.data?.date);
  const shownDay = day.data;
  const pending = !!shownDay && shownDay.date !== date && !day.error;
  const summaryText = shownDay ? figureWords(shownDay) : '';
  const summaryDate = shownDay ? `${weekdayShort(shownDay.date)} ${dayMonthShort(shownDay.date)}` : '';
  useEffect(() => {
    if (!nativeMobile) return;
    nativeNotice('summary', {
      visible: passed && !!summaryText && !pending && !day.error,
      text: summaryText, date: summaryDate, action: t.today.toTop,
    });
  }, [passed, summaryText, summaryDate, pending, day.error]);
  useEffect(() => () => nativeNotice('summary', null), []);

  const strip = <Week dates={week} rows={rows.data} shown={date} onPick={go} />;
  const fullDate = dateText(date, today);
  const otherYear = date.slice(0, 4) !== today.slice(0, 4);
  const jump = (
    <button type="button" class="btn quiet today-jump" disabled={date === today} onClick={() => go(today)}>
      {t.today.toToday}
    </button>
  );
  return (
    <div class="page today">
      <header class="day-head">
        <div class="when">
          <h1 class="t-title">
            {phone ? (
              <CalendarButton class="date" value={date} label={`${fullDate}, ${t.today.pick}`} onPick={go}>
                <span class="full-date">{fullDate}</span>
                <span class="short-date">{dayMonthShort(date)}{otherYear && <small>{date.slice(0, 4)}</small>}</span>
                <Icon name="chevron.down" size={16} />
              </CalendarButton>
            ) : <><span>{weekday(date)}</span><span class="date">{fullDate}</span></>}
          </h1>
          <div class="steps">
            {phone && jump}
            <button type="button" class="ib" aria-label={t.today.previous} onClick={() => go(addDays(date, -1))}>
              <Icon name="chevron.left" size={16} />
            </button>
            <button type="button" class="ib" aria-label={t.today.next} onClick={() => go(addDays(date, 1))}>
              <Icon name="chevron.right" size={16} />
            </button>
            {!phone && <>
              <CalendarButton class="ib" value={date} label={t.today.pick} onPick={go}>
                <Icon name="calendar" size={17} />
              </CalendarButton>
              {jump}
            </>}
            {(phone || nativeMobile) && props.menu}
          </div>
        </div>
        {!phone && strip}
      </header>

      {!nativeMobile && phone && shownDay && !day.error && (
        <button type="button" class={passed ? 'mini-head on' : 'mini-head'} disabled={!passed}
          aria-label={`${summaryText}, ${summaryDate}, ${t.today.toTop}`}
          onClick={() => window.scrollTo({ top: 0, behavior: reducedMotion() ? 'instant' : 'smooth' })}>
          <b>{summaryText}</b>
          <span>{summaryDate} <Icon name="chevron.up" size={16} /></span>
        </button>
      )}

      <Body week={phone ? strip : null} day={shownDay} pending={pending} figureRef={figure} error={!!day.error}>
        {day.error ? (
          <ErrorState error={day.error} retry={day.retry} />
        ) : shownDay ? null : (
          <Loading slow={day.slow} />
        )}
      </Body>
    </div>
  );
}

function Body(props: {
  week: ComponentChildren;
  day: Day | undefined;
  pending: boolean;
  figureRef: RefObject<HTMLDivElement | null>;
  error: boolean;
  children: ComponentChildren;
}) {
  const { day } = props;
  const notice = useDayNotice(day?.date);
  return (
    <div class="day" aria-busy={props.pending} inert={props.pending ? true : undefined}>
      <section class="left">
        <div class="summary">
          {day && !props.error && <Figure day={day} innerRef={props.figureRef} />}
          {day && !props.error && <Macros day={day} />}
          {day && props.week && !props.error && (
            <div class="log-now">
              <button type="button" class="btn primary" onClick={() => adding.set({})}>
                <Icon name="plus" size={20} />{t.nav.add}
              </button>
              <button type="button" class="btn scan-now" aria-label={t.add.scan} onClick={() => adding.set({ scan: true })}>
                <Icon name="barcode.viewfinder" size={26} />
              </button>
            </div>
          )}
          {!day && !props.error && <div class="summary-loading" aria-hidden="true"><div class="dial-frame"><CalorieDial eaten={0} goal={null} /></div></div>}
        </div>
      </section>
      <section class="right">
        {props.week}
        {props.children}
        {day && !props.error && (
          <>
            {notice?.kind === 'care' && <Notices notice={notice} />}
            <Diary key={day.date} day={day} />
            {notice && notice.kind !== 'care' && <Notices notice={notice} />}
            <DayExtras day={day} />
          </>
        )}
      </section>
    </div>
  );
}

// ---- the figure ----

type Standing = { number: number | null; words: string };
function standing(day: Day): Standing {
  const s = t.today;
  const { target } = day;
  if (!target) return { number: day.totals.kcal.value ?? 0, words: s.eaten(energyUnit()) };
  const r = target.remaining_kcal;
  if (Math.abs(r) <= CLOSE_KCAL) return { number: null, words: s.onTarget };
  return { number: Math.abs(r), words: r > 0 ? s.left(energyUnit()) : s.over(energyUnit()) };
}
/** "Room left today" only fits today; other days say the same without the word. */
const positionWords = (day: Day) => (day.target ? (day.is_today ? t.today.position : t.today.positionPast)[day.target.position] : null);

export function figureWords(day: Day): string {
  const s = standing(day);
  if (hiddenNow()) return positionWords(day) ?? '';
  if (s.number === null) return s.words;
  if (!day.target) return `${energy(s.number)} ${s.words}`;
  return (day.target.remaining_kcal > 0 ? t.today.leftText : t.today.overText)(energyText(s.number));
}
const hiddenNow = () => energyFig(0) === null;

// A pair of open palms, set in type. The second hand is reflected in CSS.
const palm = `        .:.
        :+:.
        :**:
        .+#+.             ...
         :*#+.        ..:++-'
         .+##*=:...::+**+-..:--.
         :*####****##*+=+***+-'
       .:++*#######***#*+=-....
    ..:++==+*#########****++-'
..::++=--==+*########**=-:.
++==--::-=+**####**++++=-'
=--::-=++**###*=-:..
::-==+**#**+=:.
-=+***+=-:.
*+=-:.`;

function Figure(props: { day: Day; innerRef: RefObject<HTMLDivElement | null> }) {
  const { day } = props;
  const hidden = useHidden();
  const s = standing(day);
  const eaten = day.totals.kcal.value ?? 0;
  const goal = day.target ? day.target.kcal + day.target.exercise_credit_kcal : null;
  const credit = day.target?.exercise_credit_kcal ?? 0;

  return (
    <div class="figure" ref={props.innerRef}>
      <div class="dial-frame" role="img" aria-label={figureWords(day)}>
        {(__PWA__ || nativeMobile) && (
          <div class="dial-hands" aria-hidden="true"><pre>{palm}</pre><pre>{palm}</pre></div>
        )}
        <CalorieDial eaten={eaten} goal={hidden.calories ? null : goal} />
        <div key={day.date} class="dial-center" aria-hidden="true">
          {hidden.calories ? <p class="dial-words">{positionWords(day)}</p> : s.number === null
            ? <p class="dial-words">{s.words}</p>
            : <><DialNumber value={s.number} /><span>{s.words}</span></>}
        </div>
      </div>
      <div class="dial-total-slot">
        {!hidden.calories && goal !== null && (
          <div class="dial-totals">
            <div class="dial-total"><b>{energyText(eaten)}</b><span>{t.today.eaten('').trim()}</span></div>
            <span class="dial-total-rule" aria-hidden="true" />
            <div class="dial-total"><b>{energyText(goal)}</b><span>{t.trends.target}</span></div>
          </div>
        )}
        {!hidden.calories && credit > 0 && <p class="t-small credit">{t.today.credit(energyText(credit))}</p>}
        {goal === null && <SetTarget />}
      </div>
    </div>
  );
}
function DialNumber({ value }: { value: number }) {
  const shown = useAnimatedNumber(toEnergy(value));
  return <b class="dial-number">{num(shown)}</b>;
}
const SetTarget = () => (
  <p>
    <a class="text-btn" href="#/plan">
      {t.today.setTarget}
    </a>
  </p>
);

// ---- macros ----

const MACROS = [
  ['protein', 'protein_g'],
  ['carbs', 'carbs_g'],
  ['fat', 'fat_g'],
] as const;

function Macros(props: { day: Day }) {
  const { day } = props;
  const hidden = useHidden();
  const of = day.totals.kcal.of;
  const known = Math.min(...MACROS.map(([, key]) => day.totals[key].known));
  return (
    <div class="macro-part">
    <ul class={day.target ? 'macros' : 'macros plain'}>
      {MACROS.map(([name, key]) => {
        const total = day.totals[key];
        const goal = day.target?.[key] ?? null;
        const part = goal && total.value !== null ? Math.min(1, total.value / goal) : 0;
        const q = goal ? ((total.value ?? 0) > goal * 1.05 ? 5 : Math.round(part * 4)) : 0;
        return (
          <li key={name}>
            <span class="t-small ink-2 name">{name === 'carbs' ? t.macro.carbsHead : t.macro[name]}</span>
            {hidden.macros ? goal !== null && <span class="sr">{t.cloth.quarter(t.macro[name], q)}</span> : (
              <span class="macro-value"><MacroNumber key={day.date} v={total.value} /><span class="unit">g</span></span>
            )}
            <span class="meter" aria-hidden="true" style={goal === null ? { visibility: 'hidden' } : undefined}>
              <i style={{ transform: `scaleX(${part})` }} />
            </span>
            {!hidden.macros && <span class="macro-target t-small ink-2">{goal !== null ? <><span class="sr">{t.trends.target} </span>{gramsTotal(goal)}&nbsp;g</> : '\u00a0'}</span>}
          </li>
        );
      })}
    </ul>
    {!hidden.macros && <p class="t-small ink-3 known">{known < of ? t.today.macrosKnown(known, of) : '\u00a0'}</p>}
    </div>
  );
}
function MacroNumber(props: { v: number | null }) {
  const n = useAnimatedNumber(props.v ?? 0);
  return <span class="t-large">{props.v === null ? t.common.none : gramsTotal(n)}</span>;
}

/** The cloth in one sentence. */
export function clothLabel(day: Day): string {
  const c = t.cloth;
  const hide = { kcal: hiddenNow(), macros: macroLine(day.meals[0]?.entries[0]?.nutrients ?? NONE) === null };
  const eaten = day.totals.kcal.value ?? 0;
  const goal = day.target ? day.target.kcal + day.target.exercise_credit_kcal : null;
  if (day.totals.kcal.of === 0 && !goal) return c.empty;
  const energyPart = hide.kcal ? positionWords(day) : goal !== null ? t.today.ofTarget(energy(eaten), energyText(goal)) : energyText(eaten);
  return c.label({
    energy: energyPart,
    macros: MACROS.map(([name, key]) => {
      const v = day.totals[key].value ?? 0;
      const g = day.target?.[key];
      if (hide.macros) return g ? c.quarter(t.macro[name], v > g * 1.05 ? 5 : Math.round(Math.min(1, v / g) * 4)) : '';
      return g ? c.of(t.macro[name], gramsTotal(v), gramsTotal(g)) : c.plain(t.macro[name], gramsTotal(v));
    }).filter(Boolean),
  });
}
const NONE = { protein_g: null, carbs_g: null, fat_g: null };

// ---- the week ----

/** Highest total or target, so minis next to each other can be compared. */
export const sharedDomain = (rows: DayRow[]) => Math.max(1, ...rows.map((r) => Math.max(r.kcal ?? 0, r.target_kcal ?? 0)));
export const leftOut = (r: DayRow) =>
  r.entries > 0 && !r.counted && (r.not_counted_reason === 'incomplete' || r.not_counted_reason === 'looks_partial');

/** What a day's button says: date, energy, target and whether it counts. */
export function dayLabel(r: DayRow, today: DiaryDate): string {
  return t.cloth.day({
    date: `${weekday(r.date)} ${dateText(r.date, today)}`,
    energy: r.kcal === null ? t.trends.noEntries : energyFig(r.kcal),
    target: r.kcal === null ? null : energyFig(r.target_kcal),
    state: leftOut(r) ? t.trends.leftOut : null,
  });
}

function Week(props: { dates: DiaryDate[]; rows: DayRow[] | undefined; shown: DiaryDate; onPick: (d: DiaryDate) => void }) {
  const today = useToday();
  const rows = props.rows && props.rows.length === 7 ? props.rows : undefined;
  return (
    <nav class="week" aria-label={t.today.week} style={{ '--selected-day': props.dates.indexOf(props.shown) }}>
      <i class="week-selection" aria-hidden="true" />
      {props.dates.map((d, i) => {
        const r = rows && daysBetween(rows[0].date, props.dates[0]) === 0 ? rows[i] : undefined;
        return (
          <button
            key={d}
            type="button"
            class={d === props.shown ? 'on' : undefined}
            aria-current={d === props.shown ? 'date' : undefined}
            aria-label={r ? dayLabel(r, today) : `${weekday(d)} ${dateText(d, today)}`}
            onClick={() => props.onPick(d)}
          >
            <span class="week-track" aria-hidden="true"><i style={{
              transform: `scaleY(${r?.kcal != null && r.target_kcal ? Math.min(1, r.kcal / r.target_kcal) : 0})`,
              background: r?.kcal != null && r.target_kcal && r.kcal > r.target_kcal ? 'var(--dial-over)' : undefined,
            }} /></span>
            <span>
              {weekdayLetter(d)} {dayNumber(d)}
            </span>
          </button>
        );
      })}
    </nav>
  );
}


/** True once the element has scrolled above the window. */
function useScrolledPast(ref: RefObject<HTMLElement | null>, on: boolean, date: DiaryDate | undefined) {
  const [past, setPast] = useState(false);
  useEffect(() => {
    if (!on || !ref.current) return setPast(false);
    const io = new IntersectionObserver(([e]) => setPast(!e.isIntersecting && e.boundingClientRect.top < 0));
    io.observe(ref.current);
    return () => io.disconnect();
  }, [on, date]);
  return past;
}

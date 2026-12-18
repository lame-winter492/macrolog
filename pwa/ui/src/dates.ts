// Calendar dates as 'YYYY-MM-DD'. Worked out in UTC so no time zone can shift a day.
// Names follow the app's language, not the system's.
import type { DiaryDate, Settings } from './api';

const parse = (d: DiaryDate) => new Date(`${d}T00:00:00Z`);
const iso = (d: Date) => d.toISOString().slice(0, 10);
let locale = 'en-GB';
export const setDateLanguage = (l: string) => {
  locale = l;
};
const fmt = (o: Intl.DateTimeFormatOptions) => {
  const made: Record<string, Intl.DateTimeFormat> = {};
  return (d: DiaryDate) => (made[locale] ??= new Intl.DateTimeFormat(locale, { timeZone: 'UTC', ...o })).format(parse(d));
};

export const addDays = (d: DiaryDate, n: number): DiaryDate => {
  const x = parse(d);
  x.setUTCDate(x.getUTCDate() + n);
  return iso(x);
};
export const addMonths = (d: DiaryDate, n: number): DiaryDate => {
  const x = parse(`${d.slice(0, 7)}-01`);
  x.setUTCMonth(x.getUTCMonth() + n);
  return iso(x);
};
export const daysBetween = (a: DiaryDate, b: DiaryDate) => Math.round((parse(b).getTime() - parse(a).getTime()) / 86_400_000);
/** 0 is Sunday. */
export const weekdayOf = (d: DiaryDate) => parse(d).getUTCDay();

const START: Record<Settings['week_start'], number> = { sunday: 0, monday: 1, saturday: 6 };
export const startOfWeek = (d: DiaryDate, start: Settings['week_start']) =>
  addDays(d, -((weekdayOf(d) - START[start] + 7) % 7));
export const weekOf = (d: DiaryDate, start: Settings['week_start']) => {
  const s = startOfWeek(d, start);
  return Array.from({ length: 7 }, (_, i) => addDays(s, i));
};
export const firstOfMonth = (d: DiaryDate) => `${d.slice(0, 7)}-01`;
export const lastOfMonth = (d: DiaryDate) => addDays(addMonths(d, 1), -1);
export const dayNumber = (d: DiaryDate) => Number(d.slice(8));

export const weekday = fmt({ weekday: 'long' });
export const weekdayShort = fmt({ weekday: 'short' });
export const weekdayLetter = fmt({ weekday: 'narrow' });
export const dayMonth = fmt({ day: 'numeric', month: 'long' });
export const dayMonthShort = fmt({ day: 'numeric', month: 'short' });
export const monthYear = fmt({ month: 'long', year: 'numeric' });
export const monthShort = fmt({ month: 'short' });
const withYear = fmt({ day: 'numeric', month: 'long', year: 'numeric' });

/** "18 December", with the year when it isn't this one. */
export const dateText = (d: DiaryDate, today: DiaryDate) => (d.slice(0, 4) === today.slice(0, 4) ? dayMonth(d) : withYear(d));
/** How near a day is. Each language builds its own sentence from it. */
export interface DayRef {
  kind: 'today' | 'yesterday' | 'tomorrow' | 'weekday' | 'date';
  /** "Thursday" or "3 December"; for the near ones the weekday. */
  text: string;
}
export const dayRef = (d: DiaryDate, today: DiaryDate): DayRef => {
  const n = daysBetween(d, today);
  const kind = n === 0 ? 'today' : n === 1 ? 'yesterday' : n === -1 ? 'tomorrow' : n > 1 && n < 7 ? 'weekday' : 'date';
  return { kind, text: kind === 'date' ? dateText(d, today) : weekday(d) };
};
const monthLong = fmt({ month: 'long' });
export const monthNames = () => Array.from({ length: 12 }, (_, i) => monthLong(`2024-${String(i + 1).padStart(2, '0')}-01`));
/** Monday first, as the plan stores its weekday shift. */
export const mondayFirst = (f: (d: DiaryDate) => string) => Array.from({ length: 7 }, (_, i) => f(addDays('2024-01-01', i)));
/** Date and time of an instant on this computer's clock. */
export const instantText = (instant: string) =>
  new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(instant));
export const instantDay = (instant: string) =>
  new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(instant));
export const minutesText = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
export const parseMinutes = (t: string) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(t);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

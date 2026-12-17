import type { JSX } from 'preact';
import { useCallback, useEffect, useState } from 'preact/hooks';
import { api, type Day, type DayTotal, type Entry, type Meal } from '../api';
import { AddEntry } from '../components/AddEntry';
import { EntryEditor } from '../components/EntryEditor';
import { Chevron, ChevronLeft, Moon, Plus, Snack, Sun, Sunrise } from '../components/icons';
import { CaloriesTile, MacroTile, MiniRing } from '../components/Progress';
import { addDays, errorText, grams, kcal, MACROS, MEALS, parseDate, prettyDate, today, unitLabel } from '../util';

const MEAL_ICON: Record<Meal, () => JSX.Element> = {
  breakfast: () => <Sunrise />,
  lunch: () => <Sun />,
  dinner: () => <Moon />,
  snacks: () => <Snack />,
};

/** The meal you're most likely logging right now. */
function mealForNow(): Meal {
  const h = new Date().getHours();
  if (h >= 4 && h < 11) return 'breakfast';
  if (h >= 11 && h < 16) return 'lunch';
  if (h >= 17 && h < 22) return 'dinner';
  return 'snacks';
}

/** Monday of the week that contains `d`. */
function weekStart(d: string): string {
  const wd = (parseDate(d).getDay() + 6) % 7;
  return addDays(d, -wd);
}

export function Today(props: { date: string; setDate: (d: string) => void }) {
  const { date, setDate } = props;
  const [day, setDay] = useState<Day | null>(null);
  const [week, setWeek] = useState<Map<string, DayTotal>>(new Map());
  const [error, setError] = useState('');
  const [adding, setAdding] = useState<Meal | null>(null);
  const [editing, setEditing] = useState<Entry | null>(null);
  const start = weekStart(date);

  const load = useCallback(() => {
    Promise.all([api.day(date), api.history(start, addDays(start, 6))]).then(
      ([d, w]) => {
        setDay(d);
        setWeek(new Map(w.map((x) => [x.date, x])));
        setError('');
      },
      (e) => setError(errorText(e)),
    );
  }, [date, start]);
  useEffect(load, [load]);

  const t = today();

  return (
    <div class="today">
      <div class="day-head">
        <div>
          <p class="eyebrow">{parseDate(date).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}</p>
          <h1>{prettyDate(date)}</h1>
        </div>
        <div class="row">
          {date !== t && (
            <button class="pill" onClick={() => setDate(t)}>
              Today
            </button>
          )}
          <label class="pill icon-pill date-pick" title="Pick a date">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
              <rect x="4" y="5" width="16" height="15" rx="3" />
              <path d="M4 10h16M9 3v4M15 3v4" />
            </svg>
            <input type="date" value={date} onChange={(e) => e.currentTarget.value && setDate(e.currentTarget.value)} aria-label="Pick a date" />
          </label>
        </div>
      </div>

      <section class="tile week">
        <button class="icon-btn" onClick={() => setDate(addDays(date, -7))} aria-label="Previous week">
          <ChevronLeft />
        </button>
        <div class="week-days">
          {Array.from({ length: 7 }, (_, i) => {
            const d = addDays(start, i);
            const total = week.get(d)?.kcal ?? 0;
            return (
              <button class={`wday${d === date ? ' on' : ''}${d === t ? ' is-today' : ''}`} onClick={() => setDate(d)} aria-label={prettyDate(d)}>
                <span class="wd-name">{parseDate(d).toLocaleDateString(undefined, { weekday: 'narrow' })}</span>
                <span class="wd-ring">
                  <MiniRing value={total} goal={day?.goals.kcal ?? 0} />
                  <span class="wd-num">{parseDate(d).getDate()}</span>
                </span>
              </button>
            );
          })}
        </div>
        <button class="icon-btn" onClick={() => setDate(addDays(date, 7))} aria-label="Next week">
          <Chevron size={20} />
        </button>
      </section>

      {error && <p class="error">{error}</p>}
      {day && (
        <>
          <CaloriesTile totals={day.totals} goals={day.goals} onLog={() => setAdding(mealForNow())} />
          <div class="macro-row">
            {MACROS.map((m) => (
              <MacroTile kind={m.key} label={m.label} value={day.totals[m.key]} goal={day.goals[m.key]} />
            ))}
          </div>

          <h2 class="section-title">Meals</h2>
          <div class="meals">
            {MEALS.map((meal) => {
              const items = day.entries.filter((e) => e.meal === meal.id);
              const total = items.reduce((s, e) => s + e.kcal, 0);
              return (
                <section class={`tile meal ${meal.id}`}>
                  <header class="tile-head">
                    <span class={`badge meal-badge ${meal.id}`}>{MEAL_ICON[meal.id]()}</span>
                    <div class="grow">
                      <h3>{meal.label}</h3>
                      <p class="sub">{items.length ? `${items.length} ${items.length === 1 ? 'item' : 'items'}` : 'Nothing yet'}</p>
                    </div>
                    {items.length > 0 && (
                      <span class="meal-kcal">
                        <b>{kcal(total)}</b> kcal
                      </span>
                    )}
                    <button class="pill icon-pill" onClick={() => setAdding(meal.id)} aria-label={`Add to ${meal.label}`}>
                      <Plus />
                    </button>
                  </header>
                  {items.length > 0 && (
                    <ul class="entries">
                      {items.map((e) => (
                        <li>
                          <button class="entry" onClick={() => setEditing(e)}>
                            <span class="entry-name">
                              {e.food_name}
                              <small>
                                {grams(e.quantity)} {unitLabel(e.unit, null, e.quantity)}
                              </small>
                            </span>
                            <span class="entry-macros">
                              <span class="chip protein">P {grams(e.protein)}</span>
                              <span class="chip carbs">C {grams(e.carbs)}</span>
                              <span class="chip fat">F {grams(e.fat)}</span>
                            </span>
                            <span class="entry-kcal">{kcal(e.kcal)}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              );
            })}
          </div>
        </>
      )}

      {adding && <AddEntry date={date} meal={adding} onClose={() => setAdding(null)} onLogged={load} />}
      {editing && <EntryEditor entry={editing} onClose={() => setEditing(null)} onChanged={load} />}
    </div>
  );
}

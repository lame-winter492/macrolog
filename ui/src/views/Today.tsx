import { useCallback, useEffect, useState } from 'preact/hooks';
import { api, type Day, type Entry, type Meal } from '../api';
import { AddEntry } from '../components/AddEntry';
import { EntryEditor } from '../components/EntryEditor';
import { DailyProgress } from '../components/Progress';
import { addDays, errorText, grams, kcal, MEALS, prettyDate, today, unitLabel } from '../util';

export function Today(props: { date: string; setDate: (d: string) => void }) {
  const { date, setDate } = props;
  const [day, setDay] = useState<Day | null>(null);
  const [error, setError] = useState('');
  const [adding, setAdding] = useState<Meal | null>(null);
  const [editing, setEditing] = useState<Entry | null>(null);

  const load = useCallback(() => {
    api.day(date).then(
      (d) => {
        setDay(d);
        setError('');
      },
      (e) => setError(errorText(e)),
    );
  }, [date]);
  useEffect(load, [load]);

  return (
    <div class="today">
      <div class="date-nav">
        <button class="icon-btn" onClick={() => setDate(addDays(date, -1))} aria-label="Previous day">
          <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true">
            <path d="M12.5 4.5L7 10l5.5 5.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" />
          </svg>
        </button>
        <label class="date-label">
          <h1>{prettyDate(date)}</h1>
          <input type="date" value={date} onChange={(e) => e.currentTarget.value && setDate(e.currentTarget.value)} aria-label="Pick a date" />
        </label>
        <button class="icon-btn" onClick={() => setDate(addDays(date, 1))} aria-label="Next day">
          <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true">
            <path d="M7.5 4.5L13 10l-5.5 5.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" />
          </svg>
        </button>
        {date !== today() && (
          <button class="btn ghost small" onClick={() => setDate(today())}>
            Back to today
          </button>
        )}
      </div>

      {error && <p class="error">{error}</p>}
      {day && (
        <div class="today-grid">
          <DailyProgress totals={day.totals} goals={day.goals} />
          <div class="meals">
            {MEALS.map((meal) => {
              const items = day.entries.filter((e) => e.meal === meal.id);
              const total = items.reduce((s, e) => s + e.kcal, 0);
              return (
                <section class="card meal">
                  <header class="meal-head">
                    <h2>{meal.label}</h2>
                    <span class="meal-kcal">{items.length ? `${kcal(total)} kcal` : ''}</span>
                    <button class="btn small" onClick={() => setAdding(meal.id)}>
                      + Add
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
                              <span class="protein-text">P {grams(e.protein)}</span>
                              <span class="carbs-text">C {grams(e.carbs)}</span>
                              <span class="fat-text">F {grams(e.fat)}</span>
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
        </div>
      )}

      {adding && <AddEntry date={date} meal={adding} onClose={() => setAdding(null)} onLogged={load} />}
      {editing && <EntryEditor entry={editing} onClose={() => setEditing(null)} onChanged={load} />}
    </div>
  );
}

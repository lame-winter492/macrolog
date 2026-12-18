// A meal-first diary: tap a food to edit it, or use the meal's plus and menu.
import { useState } from 'preact/hooks';
import { copyEntries, deleteEntry, done, moveEntry } from '../actions';
import { api, type Day, type DiaryDate, type Entry } from '../api';
import { DayDialog, NameDialog } from '../components/Dialogs';
import { Kcal, energyFig, useHidden } from '../components/figures';
import { Icon } from '../components/Icon';
import { Menu, type MenuItem } from '../components/Menu';
import { toast } from '../components/Toast';
import { useQuery, useToday } from '../data';
import { addDays, dayRef } from '../dates';
import { amountText } from '../format';
import { entryName, mealName, t } from '../strings';
import { adding, editingEntry } from '../ui';

type Meal = Day['meals'][number];

export function Diary({ day }: { day: Day }) {
  const today = useToday();
  const hidden = useHidden();
  const [copying, setCopying] = useState<number[] | null>(null);
  const [saving, setSaving] = useState<Meal | null>(null);
  const likely = day.meals.find((meal) => meal.slot.id === day.suggested_meal_id);
  const offer = day.is_today && likely !== undefined && likely.entries.length === 0;
  const suggestionKey = offer ? `suggest:${day.date}:${day.suggested_meal_id}` : null;
  const suggestion = useQuery(suggestionKey, () => api.suggestions({ date: day.date, meal_id: day.suggested_meal_id }));
  const last = suggestion.key === suggestionKey ? suggestion.data?.last_time : undefined;

  return (
    <div class="diary" aria-label={t.today.table}>
      {day.meals.map((meal) => {
        const name = mealName(meal.slot);
        return (
          <section class="meal-group" key={meal.slot.id}>
            <header class="meal-heading">
              <h2 class="t-head">{name}</h2>
              {!hidden.calories && meal.entries.length > 0 && (
                <span class="meal-energy"><Kcal v={meal.totals.kcal.value} unit /></span>
              )}
              {meal.entries.length > 0 && (
                <Menu small label={t.common.moreFor(name)} items={[
                  ...copyItems(meal.entries, day.date, today, setCopying),
                  'rule',
                  { label: t.today.meal.save, icon: 'fork.knife', onSelect: () => setSaving(meal) },
                ]} />
              )}
              <button type="button" class="ib meal-add" aria-label={t.today.addTo(name)}
                onClick={() => adding.set({ meal_id: meal.slot.id })}>
                <Icon name="plus" size={18} />
              </button>
            </header>
            {meal.entries.length > 0 && (
              <ul class="meal-entries">
                {meal.entries.map((entry) => <Row key={entry.id} entry={entry} day={day} onCopy={setCopying} />)}
              </ul>
            )}
            {offer && meal === likely && last && last.entry_ids.length > 0 && (
              <button type="button" class="again" onClick={() => void copyEntries(last.entry_ids, day.date, meal.slot.id)}>
                <Icon name="doc.on.doc" size={14} />
                {t.today.copyLast(dayRef(last.date, day.date), name, energyFig(last.kcal))}
              </button>
            )}
          </section>
        );
      })}
      <DayDialog
        open={copying !== null}
        value={today}
        label={t.today.copyTitle}
        onClose={() => setCopying(null)}
        onPick={(date) => void copyEntries(copying!, date, null)}
      />
      <NameDialog
        open={saving !== null}
        title={t.today.meal.save}
        label={t.today.meal.name}
        start={saving ? mealName(saving.slot) : ''}
        onClose={() => setSaving(null)}
        onSave={async (name) => {
          const ids = saving!.entries.map((entry) => entry.id);
          if (await done(() => api.saveMeal({ id: null, name, entry_ids: ids }))) toast(t.today.mealSaved(name));
        }}
      />
    </div>
  );
}

function copyItems(entries: Entry[], date: DiaryDate, today: DiaryDate, pick: (ids: number[]) => void): MenuItem[] {
  const ids = entries.map((entry) => entry.id);
  const tomorrow = addDays(today, 1);
  return [
    ...(date !== today ? [{ label: t.today.entry.copyToday, onSelect: () => void copyEntries(ids, today, null) }] : []),
    ...(date !== tomorrow ? [{ label: t.today.entry.copyTomorrow, onSelect: () => void copyEntries(ids, tomorrow, null) }] : []),
    { label: t.today.entry.copyPick, icon: 'calendar' as const, onSelect: () => pick(ids) },
  ].map((item) => ({ icon: 'doc.on.doc' as const, ...item }));
}

function Row({ entry, day, onCopy }: { entry: Entry; day: Day; onCopy(ids: number[]): void }) {
  const today = useToday();
  const name = entryName(entry);
  const amount = entry.amount ? amountText(entry.amount, entry.amount_label) : null;
  const tag = entry.kind === 'recipe' ? t.foods.recipe : entry.brand;
  const details = [tag, amount].filter(Boolean).join(' · ');
  const open = () => editingEntry.set(entry.id);
  return (
    <li class="meal-entry">
      <button type="button" class="row-open" onClick={open}>
        <span class="entry-text">
          <span class="name">{name}</span>
          {details && <span class="second">{details}</span>}
        </span>
        <span class="entry-energy"><Kcal v={entry.nutrients.kcal} /></span>
      </button>
      <span class="entry-actions">
        <Menu small label={t.common.moreFor(name)} items={[
          { label: t.common.edit, icon: 'pencil', onSelect: open },
          'rule',
          ...copyItems([entry], day.date, today, onCopy),
          'rule',
          ...day.meals.filter((meal) => meal.slot.id !== entry.meal_id)
            .map((meal): MenuItem => ({ label: t.today.entry.moveTo(mealName(meal.slot)), icon: 'arrow.right', onSelect: () => void moveEntry(entry, meal.slot.id) })),
          'rule',
          { label: t.common.delete, icon: 'trash', danger: true, onSelect: () => void deleteEntry(entry) },
        ]} />
      </span>
    </li>
  );
}

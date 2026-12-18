// One entry of the diary, opened: change its amount, day or meal, or delete it.
import { useEffect, useState } from 'preact/hooks';
import { act, copyEntries, deleteEntry } from '../actions';
import { api, type Day, type Entry, type Food } from '../api';
import { AmountChips, AmountFields, Worth, asAmount, usePreview, type AmountDraft } from '../components/AmountEditor';
import { DayDialog } from '../components/Dialogs';
import { DateField, Select } from '../components/Fields';
import { Reveal, energyFig, useHidden } from '../components/figures';
import { Menu, type MenuItem } from '../components/Menu';
import { Sheet, SheetHead } from '../components/Sheet';
import { toast } from '../components/Toast';
import { useQuery, useToday } from '../data';
import { addDays } from '../dates';
import { entryName, mealName, t } from '../strings';
import { editingEntry, viewedDay } from '../ui';
import { QuickFields } from './Add';

export function EntryDetail() {
  const id = editingEntry.use();
  const close = () => editingEntry.set(null);
  return (
    <Sheet open={id !== null} onClose={close} label={t.common.edit}>
      {id !== null && <Detail key={id} id={id} onClose={close} />}
    </Sheet>
  );
}

function Detail(props: { id: number; onClose: () => void }) {
  const today = useToday();
  const date = viewedDay.use() ?? today;
  const day = useQuery(`day:${date}`, () => api.day(date)).data;
  const found = day?.meals.flatMap((m) => m.entries).find((e) => e.id === props.id);
  const [entry, setEntry] = useState(found);
  useEffect(() => {
    if (found) setEntry(found);
  }, [found]);
  const food = useQuery(entry?.food_id != null ? `food:${entry.food_id}` : null, () => api.food(entry!.food_id!)).data;
  if (!entry || !day || (entry.kind !== 'quick' && !food)) return <SheetHead title={t.common.edit} onClose={props.onClose} />;
  return <Form key={`${entry.updated_at}${entry.food_changed}`} entry={entry} day={day} food={food} onClose={props.onClose} />;
}

function Form(props: { entry: Entry; day: Day; food: Food | undefined; onClose: () => void }) {
  const { entry: e, day, food } = props;
  const today = useToday();
  const hidden = useHidden();
  const quick = e.kind === 'quick';
  const name = entryName(e);
  const n = e.nutrients;
  const start = { protein_g: n.protein_g, carbs_g: n.carbs_g, fat_g: n.fat_g };
  const [draft, setDraft] = useState<AmountDraft>(e.amount ?? { quantity: null, unit: 'g', portion_id: null });
  const [date, setDate] = useState(e.date);
  const [meal, setMeal] = useState(e.meal_id);
  const [kcal, setKcal] = useState<number | null>(n.kcal);
  const [qname, setQname] = useState(e.name);
  const [macros, setMacros] = useState(start);
  const [tried, setTried] = useState(false);
  const [copying, setCopying] = useState(false);
  const amount = asAmount(draft);
  const worth = usePreview(quick ? null : { entry_id: e.id }, amount);
  const newer = usePreview(!quick && e.food_changed ? { entry_id: e.id, use_current_values: true } : null, amount);
  const bad = worth.error?.code === 'unit_not_convertible';

  const submit = async (useNewer = false) => {
    setTried(true);
    if (quick ? !kcal : !amount || bad) return;
    const was = quick ? { quick: { name: e.unnamed ? null : e.name, kcal: n.kcal, ...start } } : { amount: e.amount! };
    const now = quick ? { quick: { name: qname.trim() || null, kcal: kcal!, ...macros } } : { amount: amount! };
    const saved = await act(() => api.updateEntry({ id: e.id, date, meal_id: meal, ...now, ...(useNewer && { use_current_values: true }) }));
    if (!saved || useNewer) return;
    toast(t.today.changed(entryName(saved)), () => act(() => api.updateEntry({ id: e.id, date: e.date, meal_id: e.meal_id, ...was })));
    props.onClose();
  };
  const copy = (to: string) => {
    props.onClose();
    void copyEntries([e.id], to, null);
  };
  const tomorrow = addDays(today, 1);
  const copies: MenuItem[] = [
    ...(e.date !== today ? [{ label: t.today.entry.copyToday, icon: 'doc.on.doc' as const, onSelect: () => copy(today) }] : []),
    ...(e.date !== tomorrow ? [{ label: t.today.entry.copyTomorrow, icon: 'doc.on.doc' as const, onSelect: () => copy(tomorrow) }] : []),
    { label: t.today.entry.copyPick, icon: 'calendar', onSelect: () => setCopying(true) },
  ];
  const a = worth.data && energyFig(worth.data.nutrients.kcal);
  const b = newer.data && energyFig(newer.data.nutrients.kcal);
  return (
    <>
      <SheetHead title={t.common.edit} onClose={props.onClose}>
        <Menu label={t.common.moreFor(name)} items={copies} />
      </SheetHead>
      <form
        class="sheet-form"
        onSubmit={(ev) => {
          ev.preventDefault();
          void submit();
        }}
      >
        <div class="sheet-body stack">
          {quick && (
            <>

              <Reveal when={hidden.calories}>
                <QuickFields kcal={kcal} setKcal={setKcal} name={qname} setName={setQname} macros={macros} setMacros={setMacros} tried={tried} />
              </Reveal>
            </>
          )}
          {!quick && food && (
            <>
              <div class="food-title">
                <a class="t-large" href={`#/foods/${food.id}`}>
                  {name}
                </a>
                {e.brand && <p class="ink-3">{e.brand}</p>}
              </div>
              <AmountFields
                food={food}
                value={draft}
                onChange={setDraft}
                big
                autofocus
                error={bad ? t.amount.notConvertible : tried && !amount && t.amount.tooSmall}
              />
              <AmountChips food={food} value={draft} onPick={setDraft} />
              <Worth nutrients={amount && !bad ? (worth.data?.nutrients ?? null) : null} />
              {e.food_changed && (
                <div class="note stack-s">
                  <p>{t.amount.newer}</p>
                  {a && b && <p class="ink-2">{t.amount.newerWas(a, b)}</p>}
                  <p>
                    <button type="button" class="text-btn" onClick={() => void submit(true)}>
                      {t.amount.useNewer}
                    </button>
                  </p>
                </div>
              )}
            </>
          )}
          <div class="two">
            <DateField label={t.amount.date} value={date} onChange={setDate} />
            <Select label={t.add.meal} value={meal} options={day.meals.map((m) => ({ value: m.slot.id, label: mealName(m.slot) }))} onChange={setMeal} />
          </div>
        </div>
        <footer class="sheet-foot">
          <button
            type="button"
            class="btn danger"
            onClick={() => {
              props.onClose();
              void deleteEntry(e);
            }}
          >
            {t.common.delete}
          </button>
          <button type="submit" class="btn primary grow-1">
            {t.common.save}
          </button>
        </footer>
      </form>
      <DayDialog open={copying} value={today} label={t.today.copyTitle} onClose={() => setCopying(false)} onPick={copy} />
    </>
  );
}

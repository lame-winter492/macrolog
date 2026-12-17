import { useEffect, useState } from 'preact/hooks';
import { api, type Entry, type Food, type Meal } from '../api';
import { errorText } from '../util';
import { AmountStep } from './AddEntry';
import { Modal } from './Modal';

/** A stand-in food built from the entry itself, for foods that have since been deleted. */
function foodFromEntry(e: Entry): Food {
  const per = e.unit === 'g' ? 100 / e.quantity : 1 / e.quantity;
  return {
    id: e.food_id,
    name: e.food_name,
    basis: e.unit === 'g' ? 'per100g' : 'serving',
    kcal: e.kcal * per,
    protein: e.protein * per,
    carbs: e.carbs * per,
    fat: e.fat * per,
  };
}

export function EntryEditor(props: { entry: Entry; onClose: () => void; onChanged: () => void }) {
  const e = props.entry;
  const [food, setFood] = useState<Food | null>(null);
  const [meal, setMeal] = useState<Meal>(e.meal);
  const [error, setError] = useState('');

  useEffect(() => {
    api.listFoods().then(
      (foods) => setFood(foods.find((f) => f.id === e.food_id) ?? foodFromEntry(e)),
      () => setFood(foodFromEntry(e)),
    );
  }, [e.id]);

  const remove = async () => {
    try {
      await api.deleteEntry(e.id);
      props.onChanged();
      props.onClose();
    } catch (err) {
      setError(errorText(err));
    }
  };

  return (
    <Modal title="Edit entry" onClose={props.onClose}>
      {food && (
        <AmountStep
          food={food}
          meal={meal}
          setMeal={setMeal}
          initial={{ quantity: e.quantity, unit: e.unit }}
          submitLabel="Save"
          extra={
            <button type="button" class="btn danger ghost" onClick={remove}>
              Remove
            </button>
          }
          onSubmit={async (quantity, unit) => {
            await api.updateEntry({ id: e.id, meal, quantity, unit });
            props.onChanged();
            props.onClose();
          }}
        />
      )}
      {error && <p class="error">{error}</p>}
    </Modal>
  );
}

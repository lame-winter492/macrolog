import type { Food, LogItem } from '../api';
import { aiPreferences } from '../ai/preferences';
import { aiWords } from '../ai/strings';
import { Icon } from '../components/Icon';
import { recipeForm } from '../ui';

export interface AiRecipeActionProps {
  text?: string;
  onLog?: (items: LogItem[]) => Promise<boolean>;
  onSaved?: (food: Food) => void;
}

/** Place inside Add's action list. Opening the form performs no provider request. */
export function AiRecipeAction({ text = '', onSaved, onLog }: AiRecipeActionProps) {
  const { enabled } = aiPreferences.use();
  if (!enabled) return null;
  return (
    <li>
      <button type="button" class="action-row" onClick={() => recipeForm.set({ food_id: null, aiText: text, onSaved, onLog })}>
        <Icon name="plus" size={14} />
        {aiWords().action}
      </button>
    </li>
  );
}

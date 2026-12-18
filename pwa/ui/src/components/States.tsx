import type { ApiError } from '../api';
import { t } from '../strings';

export const errorText = (e: ApiError) =>
  e.code === 'code_in_use' && e.details.name ? t.error.codeInUse(e.details.name) : t.error.code[e.code];

export function ErrorState(props: { error: ApiError; retry: () => void }) {
  return (
    <div class="quiet-state" role="alert">
      <h2 class="t-head">{t.error.title}</h2>
      <p>{errorText(props.error)}</p>
      <div class="actions">
        <button type="button" class="btn" onClick={props.retry}>
          {t.common.tryAgain}
        </button>
      </div>
    </div>
  );
}
export function Loading(props: { slow: boolean }) {
  return (
    <p class="quiet-state" role="status">
      {props.slow ? t.common.loading : '\u00a0'}
    </p>
  );
}

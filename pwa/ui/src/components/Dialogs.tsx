// Small questions: a name, a day, yes or no.
import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import type { DiaryDate } from '../api';
import { t } from '../strings';
import { Calendar, TextField } from './Fields';
import { Sheet } from './Sheet';

export function NameDialog(props: {
  open: boolean;
  title: string;
  label: string;
  start: string;
  onClose: () => void;
  onSave: (name: string) => void;
}) {
  const [name, setName] = useState(props.start);
  const [tried, setTried] = useState(false);
  useEffect(() => {
    if (!props.open) return;
    setName(props.start);
    setTried(false);
  }, [props.open]);
  return (
    <Sheet open={props.open} onClose={props.onClose} kind="ask" label={props.title}>
      <h2 class="t-head">{props.title}</h2>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!name.trim()) return setTried(true);
          props.onSave(name.trim());
          props.onClose();
        }}
      >
        <TextField label={props.label} value={name} onChange={setName} autofocus error={tried && !name.trim() && t.error.field.required} />
        <div class="actions end">
          <button type="button" class="btn" onClick={props.onClose}>
            {t.common.cancel}
          </button>
          <button type="submit" class="btn primary">
            {t.common.save}
          </button>
        </div>
      </form>
    </Sheet>
  );
}

export function DayDialog(props: { open: boolean; value: DiaryDate; label: string; onClose: () => void; onPick: (d: DiaryDate) => void }) {
  return (
    <Sheet open={props.open} onClose={props.onClose} kind="ask" label={props.label}>
      <h2 class="t-head">{props.label}</h2>
      <div class="calendar inline">
        {props.open && (
          <Calendar
            value={props.value}
            onPick={(d) => {
              props.onClose();
              props.onPick(d);
            }}
          />
        )}
      </div>
      <div class="actions">
        <button type="button" class="btn" onClick={props.onClose}>
          {t.common.cancel}
        </button>
      </div>
    </Sheet>
  );
}

/** A question with a safe answer (first and primary) and one that goes on. */
export function AskDialog(props: {
  open: boolean;
  title: string;
  children?: ComponentChildren;
  stay: string;
  go: string;
  danger?: boolean;
  onClose: () => void;
  onGo: () => void;
}) {
  return (
    <Sheet open={props.open} onClose={props.onClose} kind="ask" label={props.title}>
      <h2 class="t-head">{props.title}</h2>
      {props.children}
      <div class="actions">
        <button
          type="button"
          class={props.danger ? 'btn danger' : 'btn'}
          onClick={() => {
            props.onClose();
            props.onGo();
          }}
        >
          {props.go}
        </button>
        <button type="button" class="btn primary" autofocus onClick={props.onClose}>
          {props.stay}
        </button>
      </div>
    </Sheet>
  );
}

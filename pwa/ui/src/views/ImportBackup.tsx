// Reading a backup: pick a file, see what is in it, then replace everything or leave it.
import { useRef, useState } from 'preact/hooks';
import { fail } from '../actions';
import { api, type ImportPreview } from '../api';
import { AskDialog } from '../components/Dialogs';
import { toast } from '../components/Toast';
import { changed, loadBasics } from '../data';
import { dateText } from '../dates';
import { num } from '../format';
import { t } from '../strings';

export function useImport(after?: () => void) {
  const input = useRef<HTMLInputElement>(null);
  const [found, setFound] = useState<{ content: string; has: ImportPreview } | null>(null);
  const [open, setOpen] = useState(false);
  const s = t.settings;
  const read = async (file: File) => {
    try {
      const content = await file.text();
      setFound({ content, has: await api.previewImport(content) });
      setOpen(true);
    } catch (e) {
      fail(e);
    }
  };
  const run = async () => {
    if (!found) return;
    try {
      await api.importData(found.content);
      await loadBasics();
      changed();
      toast(s.imported);
      after?.();
    } catch (e) {
      fail(e);
    }
  };
  const has = found?.has;
  const parts = (
    <>
      <input
        ref={input}
        type="file"
        accept=".json,application/json"
        class="sr"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(e) => {
          const file = e.currentTarget.files?.[0];
          e.currentTarget.value = '';
          if (file) void read(file);
        }}
      />
      <AskDialog open={open} title={s.importTitle} stay={t.common.cancel} go={s.importDo} danger onClose={() => setOpen(false)} onGo={() => void run()}>
        {has && (
          <p>
            {s.importHas(has.foods, has.entries, has.weights, (n) => num(n))}
            {has.from && has.to && `, ${s.importRange(dateText(has.from, '0000'), dateText(has.to, '0000'))}`}
          </p>
        )}
        <p class="ink-2">{s.importWarn}</p>
      </AskDialog>
    </>
  );
  return { pick: () => input.current?.click(), parts };
}

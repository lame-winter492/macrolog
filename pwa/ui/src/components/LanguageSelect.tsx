import { useId, useRef, useState } from 'preact/hooks';
import { applyLanguage, languagePref, t, type LanguagePref } from '../strings';
import { Select } from './Fields';
import { Icon } from './Icon';
import { place } from './Menu';

const languages = ['system', 'de', 'en'] as const;

/** A browser popover avoids reopening the iOS system picker immediately after a rerender. */
export function LanguageSelect(props: { quiet?: boolean }) {
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const [selected, setSelected] = useState(languagePref);
  const [open, setOpen] = useState(false);
  const options = languages.map((value) => ({ value, label: t.settings.languages[value] }));
  const label = t.settings.language;
  const choose = (value: LanguagePref) => {
    popup.current?.hidePopover();
    const focused = button.current;
    focused?.focus({ preventScroll: true });
    if (value === selected) return;
    setSelected(value);
    void applyLanguage(value).then(() => requestAnimationFrame(() => {
      // Switching actual languages briefly remounts this view. Restore focus only
      // if the focused trigger was lost and the user hasn't focused anything else.
      if (focused && !focused.isConnected && document.activeElement === document.body) {
        document.querySelector<HTMLButtonElement>('.language-trigger')?.focus({ preventScroll: true });
      }
    }));
  };
  if (!('showPopover' in HTMLElement.prototype)) {
    return <Select label={label} quietLabel={props.quiet} value={selected} options={options} onChange={choose} />;
  }
  const items = () => [...(popup.current?.querySelectorAll<HTMLButtonElement>('[role=menuitemradio]') ?? [])];
  const focusAt = (at: number) => {
    const all = items();
    if (all.length) all[(at + all.length) % all.length]?.focus({ preventScroll: true });
  };
  return (
    <div class="field language-field">
      <span class={props.quiet ? 'sr' : 'label'} id={id + '-label'}>{label}</span>
      <div class="box select">
        <button ref={button} class="language-trigger" type="button" aria-haspopup="menu" aria-expanded={open}
          popovertarget={id + '-menu'} aria-labelledby={id + '-label ' + id + '-value'}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              popup.current?.showPopover();
            }
          }}>
          <span id={id + '-value'}>{t.settings.languages[selected]}</span>
        </button>
        <Icon name="chevron.down" size={14} />
      </div>
      <div ref={popup} class="menu language-menu" id={id + '-menu'} popover="auto"
        role="menu" aria-labelledby={id + '-label'}
        onBeforeToggle={(e) => {
          if ((e as ToggleEvent).newState === 'open' && button.current && popup.current) place(button.current, popup.current);
        }}
        onToggle={(e) => {
          const shown = (e as ToggleEvent).newState === 'open';
          setOpen(shown);
          if (shown) requestAnimationFrame(() => { if (popup.current?.matches(':popover-open')) focusAt(languages.indexOf(selected)); });
        }}
        onKeyDown={(e) => {
          const all = items();
          const i = all.indexOf(document.activeElement as HTMLButtonElement);
          const j = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: all.length - 1 }[e.key];
          if (j !== undefined) {
            e.preventDefault();
            focusAt(j);
          } else if (e.key === 'Tab') {
            popup.current?.hidePopover();
          }
        }}>
        {options.map((option) => (
          <button key={option.value} type="button" role="menuitemradio" aria-checked={option.value === selected}
            tabIndex={-1} data-language={option.value} onClick={() => choose(option.value)}>
            <span>{option.label}</span>
            {option.value === selected && <Icon name="checkmark" size={16} />}
          </button>
        ))}
      </div>
    </div>
  );
}

import { applyLanguage, languagePref, t, type LanguagePref } from '../strings';
import { Select } from './Fields';

/** The two names are always in their own language, so anyone can find the way back. */
export function LanguageSelect(props: { quiet?: boolean }) {
  return (
    <Select
      label={t.settings.language}
      quietLabel={props.quiet}
      value={languagePref()}
      options={(['system', 'de', 'en'] as const).map((v) => ({ value: v, label: t.settings.languages[v] }))}
      onChange={(v: LanguagePref) => void applyLanguage(v)}
    />
  );
}

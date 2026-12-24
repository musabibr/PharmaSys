import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { Input } from '@/components/ui/input';
import { expiryNote } from '@/lib/expiry-words';
import { cn, formatExpiryMMYY, normalizeExpiry, typedExpiry } from '@/lib/utils';

interface ExpiryInputProps {
  /** Stored ISO value (YYYY-MM-DD) or '' for no expiry. */
  value: string | null | undefined;
  /** Called with the end-of-month ISO date, or '' while the text is blank or can't be read. */
  onChange: (iso: string) => void;
  id?: string;
  disabled?: boolean;
  className?: string;
  placeholder?: string;
  /** Repeats below the box in words what was typed. */
  explain?: boolean;
  'aria-label'?: string;
}

/**
 * Expiry entered as MM/YY (e.g. 06/28 = June 2028) and kept as an end-of-month
 * ISO date. A form can't be saved while the text isn't a month and year: the
 * stock would never expire, or keep the date it had before.
 */
export function ExpiryInput({ value, onChange, id, disabled, className, placeholder, explain, 'aria-label': label }: ExpiryInputProps) {
  const { t, i18n } = useTranslation();
  const noteId = React.useId();
  const inputRef = React.useRef<HTMLInputElement>(null);
  const [text, setText] = React.useState(() => formatExpiryMMYY(value));
  const [focused, setFocused] = React.useState(false);

  // Follow a value that changes from outside, but not the one typed here.
  const [known, setKnown] = React.useState(value);
  if (value !== known) {
    setKnown(value);
    setText(formatExpiryMMYY(value));
  }

  const readable = !text || !!normalizeExpiry(text);
  React.useEffect(() => {
    inputRef.current?.setCustomValidity(readable ? '' : t('Enter the expiry date as month/year, for example 06/28'));
  }, [readable, t]);

  const note = explain ? expiryNote(text, i18n.language, focused) : null;
  const box = (
    <Input
      ref={inputRef}
      id={id}
      value={text}
      onChange={(e) => {
        const typed = typedExpiry(e.target.value);
        const iso = normalizeExpiry(typed);
        setText(typed);
        setKnown(iso);
        onChange(iso);
      }}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      disabled={disabled}
      placeholder={placeholder ?? t('MM/YY')}
      inputMode="numeric"
      aria-label={label}
      aria-invalid={!readable}
      aria-describedby={note ? noteId : undefined}
      className={cn(className, !readable && !focused && 'border-destructive')}
    />
  );
  if (!note) return box;
  return (
    <>
      {box}
      <p id={noteId} className={cn('mt-1.5 text-xs text-muted-foreground', note.wrong && 'text-destructive')}>{t(note.text, note.values)}</p>
    </>
  );
}

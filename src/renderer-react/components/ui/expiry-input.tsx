import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { Input } from '@/components/ui/input';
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
  'aria-label'?: string;
}

/**
 * Expiry entered as MM/YY (e.g. 06/28 = June 2028) and kept as an end-of-month
 * ISO date. A form can't be saved while the text isn't a month and year: the
 * stock would never expire, or keep the date it had before.
 */
export function ExpiryInput({ value, onChange, id, disabled, className, placeholder, 'aria-label': label }: ExpiryInputProps) {
  const { t } = useTranslation();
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

  return (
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
      className={cn(className, !readable && !focused && 'border-destructive focus-visible:ring-destructive')}
    />
  );
}

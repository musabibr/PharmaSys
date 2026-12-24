import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Input, type InputProps } from '@/components/ui/input';
import { storedUnit, UNIT_NAMES, unitLabel } from '@/lib/utils';

/** A product's unit, typed or chosen in the user's language. The usual ones are kept under their English name. */
export function UnitInput({ value, onChange, ...props }: Omit<InputProps, 'value' | 'onChange' | 'list'> & {
  value: string;
  onChange: (unit: string) => void;
}) {
  useTranslation(); // shows them in the new language when it changes
  const listId = useId();
  const [focused, setFocused] = useState(false);
  // What is being typed, as long as it stands for the value.
  const [typed, setTyped] = useState({ text: '', unit: '' });

  return (
    <>
      <Input
        {...props}
        list={focused ? listId : undefined}
        value={focused && typed.unit === value ? typed.text : unitLabel(value)}
        onFocus={() => { setTyped({ text: unitLabel(value), unit: value }); setFocused(true); }}
        onBlur={() => setFocused(false)}
        onChange={(e) => {
          const unit = storedUnit(e.target.value);
          setTyped({ text: e.target.value, unit });
          onChange(unit);
        }}
      />
      {focused && (
        <datalist id={listId}>
          {[...new Set(UNIT_NAMES.map((unit) => unitLabel(unit)))].map((name) => <option key={name} value={name} />)}
        </datalist>
      )}
    </>
  );
}

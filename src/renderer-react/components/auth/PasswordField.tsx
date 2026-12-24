import { forwardRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { Input, type InputProps } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

interface PasswordFieldProps extends Omit<InputProps, 'type' | 'value' | 'onChange'> {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  /** Readable from the start, for a new password that is typed only once. */
  shown?: boolean;
}

/** A password that can be made readable, and that says when Caps Lock is on. */
export const PasswordField = forwardRef<HTMLInputElement, PasswordFieldProps>(
  ({ id, label, value, onChange, shown = false, ...props }, ref) => {
    const { t } = useTranslation();
    const [visible, setVisible] = useState(shown);
    const [capsLock, setCapsLock] = useState(false);
    const look = (e: KeyboardEvent | MouseEvent) => setCapsLock(e.getModifierState('CapsLock'));

    return (
      <div className="space-y-1.5">
        <Label htmlFor={id}>{label}</Label>
        <div className="flex gap-2">
          <Input
            {...props}
            ref={ref}
            id={id}
            type={visible ? 'text' : 'password'}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={look}
            onKeyUp={look}
            onMouseUp={look}
            spellCheck={false}
            autoCapitalize="off"
            className="h-11 text-base"
          />
          <Button
            type="button"
            variant="outline"
            className="h-11 shrink-0"
            aria-pressed={visible}
            aria-label={visible ? t('Hide password') : t('Show password')}
            onClick={() => setVisible(!visible)}
          >
            {visible ? t('Hide') : t('Show')}
          </Button>
        </div>
        {capsLock && <p className="text-sm font-medium text-amber-700 dark:text-amber-400" role="status">{t('Caps Lock is on.')}</p>}
      </div>
    );
  }
);
PasswordField.displayName = 'PasswordField';

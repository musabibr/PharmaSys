import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Input } from '@/components/ui/input';
import { cn, unitLabel } from '@/lib/utils';

interface QtyInputProps {
  /** Units per parent (conversion factor). cf<=1 → single (small-unit) input. */
  cf: number;
  parentUnit?: string;
  childUnit?: string;
  /** Current value in BASE (small) units. */
  valueBase: number;
  /** Emits the new value in BASE units. */
  onChangeBase: (base: number) => void;
  disabled?: boolean;
  /** Tighter widths for table cells. */
  compact?: boolean;
}

const whole = (typed: string) => parseInt(typed || '0', 10) || 0;

/**
 * Dual-unit quantity entry: "[boxes] box + [strips] strip" when cf>1, or a single
 * small-unit field when cf<=1. Emits the total in BASE (small) units. Keeps local
 * string state so a field can be cleared without snapping back to 0; re-derives from
 * valueBase when the parent resets it externally.
 */
export function QtyInput({ cf, parentUnit, childUnit, valueBase, onChangeBase, disabled, compact }: QtyInputProps) {
  const { t } = useTranslation();
  const c = cf > 1 ? cf : 1;
  const dual = cf > 1;
  const [boxes, setBoxes] = useState('');
  const [strips, setStrips] = useState('');

  // Without a small unit there is no "boxes" field, so nothing typed there may count.
  const total = (b: string, s: string) => (dual ? whole(b) * c : 0) + whole(s);

  // Re-derive the fields when the value or the pack size changes from outside to
  // something the fields don't say (form reset, row seeded, small unit removed).
  // No-op while typing, because onChangeBase keeps the value equal to the fields.
  useEffect(() => {
    if (total(boxes, strips) === valueBase) return;
    setBoxes(dual && valueBase ? String(Math.floor(valueBase / c)) : '');
    setStrips(valueBase ? String(dual ? valueBase % c : valueBase) : '');
  }, [valueBase, c]); // eslint-disable-line react-hooks/exhaustive-deps

  const emit = (b: string, s: string) => onChangeBase(total(b, s));

  const w = compact ? 'w-14' : 'w-16';
  const parentLabel = unitLabel(parentUnit, t, t('box'));
  const childLabel = unitLabel(childUnit, t, t('unit'));

  if (!dual) {
    return (
      <div className="flex items-center gap-1.5">
        <Input
          type="number" min={0} disabled={disabled}
          className={cn(w, 'text-end')}
          placeholder="0"
          value={strips}
          onChange={(e) => { setStrips(e.target.value); emit(boxes, e.target.value); }}
        />
        <span className="text-xs text-muted-foreground">{childUnit ? childLabel : unitLabel(parentUnit, t, t('unit'))}</span>
      </div>
    );
  }

  return (
    <div className="flex items-center gap-1.5">
      <Input
        type="number" min={0} disabled={disabled}
        className={cn(w, 'text-end')}
        placeholder="0"
        value={boxes}
        onChange={(e) => { setBoxes(e.target.value); emit(e.target.value, strips); }}
      />
      <span className="text-xs text-muted-foreground">{parentLabel}</span>
      <span className="text-muted-foreground">+</span>
      <Input
        type="number" min={0} disabled={disabled}
        className={cn(w, 'text-end')}
        placeholder="0"
        value={strips}
        onChange={(e) => { setStrips(e.target.value); emit(boxes, e.target.value); }}
      />
      <span className="text-xs text-muted-foreground">{childLabel}</span>
    </div>
  );
}

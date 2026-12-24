import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pencil } from 'lucide-react';
import type { CycleCountItem } from '@/api/types';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { asTyped, isQuantity, packName, packSize, plain, quantityText, typedQuantity, unitName, type Typed } from './quantities';
import { movedSince } from './round';

interface Props {
  item: CycleCountItem;
  /** `quantity`: what there was when the product was counted. Resolves to false when it could not be saved. */
  onCorrect: (item: CycleCountItem, quantity: number) => Promise<boolean>;
}

/** For administrators: a number that somebody has entered, and a way to put it right. */
export function Correction({ item, onCorrect }: Props) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  if (open) return <CorrectionForm item={item} onCorrect={onCorrect} onClose={() => setOpen(false)} />;
  return (
    <div className="flex items-center gap-3">
      <span>
        {quantityText(item.counted_quantity!, item)}
        {item.first_quantity != null && (
          <span className="block text-xs text-muted-foreground">
            {t('was {{quantity}}, corrected by {{name}}', { quantity: quantityText(item.first_quantity, item), name: item.corrected_by_username })}
          </span>
        )}
      </span>
      <Button variant="outline" size="sm" className="h-7" aria-label={`${t('Correct')}: ${item.product_name}`} onClick={() => setOpen(true)}>
        <Pencil className="me-1.5 h-3.5 w-3.5" />{t('Correct')}
      </Button>
    </div>
  );
}

function CorrectionForm({ item, onCorrect, onClose }: Props & { onClose: () => void }) {
  const { t } = useTranslation();
  const size = packSize(item);
  const [typed, setTyped] = useState<Typed>(() => asTyped(item.counted_quantity, size));
  const [busy, setBusy] = useState(false);
  /** The number is there, but it can be of the time of counting or of today. */
  const [asking, setAsking] = useState(false);
  const quantity = typedQuantity(typed, size);
  const valid = quantity !== null && !Number.isNaN(quantity);
  const moved = movedSince(item);

  const save = async (right: number) => {
    setBusy(true);
    if (await onCorrect(item, right)) onClose();
    else setBusy(false);
  };
  const submit = () => {
    if (!valid) return;
    if (moved !== 0 && quantity !== item.counted_quantity) setAsking(true);
    else save(quantity);
  };

  const field = (name: keyof Typed, label: string) => (
    <>
      <Input name={name} inputMode="numeric" autoComplete="off" autoFocus={name === 'packs'} disabled={busy}
        className={cn('w-16 text-end', !isQuantity(typed[name]) && 'border-destructive')} aria-label={`${item.product_name}: ${label}`}
        value={typed[name]} onChange={(e) => { setTyped({ ...typed, [name]: plain(e.target.value) }); setAsking(false); }} />
      <span className="text-xs text-muted-foreground">{label}</span>
    </>
  );

  return (
    <form
      className="space-y-2"
      onSubmit={(e) => { e.preventDefault(); submit(); }}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } }}
    >
      <div className="flex items-center gap-1.5">
        {field('packs', packName(item))}
        {size > 1 && <><span className="text-muted-foreground">+</span>{field('units', unitName(item))}</>}
        {!asking && <Button type="submit" size="sm" className="h-7" disabled={!valid || busy}>{t('Save')}</Button>}
        <Button type="button" size="sm" variant="outline" className="h-7" disabled={busy} onClick={onClose}>{t('Cancel')}</Button>
      </div>
      {asking && valid && (
        <div className="max-w-sm space-y-2 whitespace-normal text-sm">
          <p>
            {moved > 0
              ? t('Since it was counted, {{quantity}} went out. Were there {{number}} then, or are there {{number}} now?', { quantity: quantityText(moved, item), number: quantityText(quantity, item) })
              : t('Since it was counted, {{quantity}} came in. Were there {{number}} then, or are there {{number}} now?', { quantity: quantityText(-moved, item), number: quantityText(quantity, item) })}
          </p>
          <div className="flex gap-2">
            <Button type="button" size="sm" variant="outline" className="h-7" disabled={busy} onClick={() => save(quantity)}>{t('Then, when it was counted')}</Button>
            <Button type="button" size="sm" variant="outline" className="h-7" disabled={busy} onClick={() => save(Math.max(0, quantity + moved))}>{t('Now, on the shelf')}</Button>
          </div>
        </div>
      )}
    </form>
  );
}

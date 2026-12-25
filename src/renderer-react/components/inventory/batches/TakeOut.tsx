import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '@/api';
import type { AdjustmentType, Batch, Product } from '@/api/types';
import { html, printHtml } from '@/lib/print';
import { cn, formatQuantity } from '@/lib/utils';
import { nowText } from '@/lib/when';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { QtyInput } from '@/components/ui/qty-input';
import { isExpired } from '../../../../core/common/expiry';
import { useBatchSaved } from './useBatchSaved';

const PRINT_KEY = 'pharmasys:print-take-out';
const wantsPrint = () => localStorage.getItem(PRINT_KEY) === '1';

interface TakeOutProps {
  product: Pick<Product, 'name' | 'parent_unit' | 'child_unit' | 'conversion_factor'>;
  batch: Batch;
  onClose: () => void;
  onSaved: (text: string, undoId: string) => void;
}

/** Takes expired, damaged or missing goods of one batch out of stock. */
export function TakeOut({ product, batch, onClose, onSaved }: TakeOutProps) {
  const { t } = useTranslation();
  const packSize = product.conversion_factor > 1 ? product.conversion_factor : 1;
  const [quantity, setQuantity] = useState(batch.quantity_base);
  const [note, setNote] = useState('');
  const [other, setOther] = useState(false);
  const [print, setPrint] = useState(wantsPrint);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const amount = (base: number) => formatQuantity(base, product.parent_unit, product.child_unit, packSize);
  const expired = isExpired(batch.expiry_date);
  const left = batch.quantity_base - quantity;

  async function save(type: AdjustmentType, why: string) {
    if (quantity < 1) { setError(t('How many are you taking out?')); return; }
    if (left < 0) { setError(t('There are only {{quantity}} in this batch', { quantity: amount(batch.quantity_base) })); return; }
    if (!why.trim()) { setError(t('Say why it leaves the stock')); return; }
    setSaving(true);
    setError('');
    try {
      const { undo_id } = await api.inventory.reportDamage(batch.id, quantity, why.trim(), type);
      onSaved(t('Taken out of stock: {{quantity}}', { quantity: amount(quantity) }), undo_id);
      if (print) {
        printHtml(html`
          <h2>${t('Damage / Write-Off Report')}</h2>
          <p>${t('Generated')}: ${nowText()}</p>
          <div class="summary">
            <p><strong>${t('Product')}:</strong> ${product.name}</p>
            <p><strong>${t('Batch')}:</strong> ${batch.batch_number ?? '—'}</p>
            <p><strong>${t('Reason')}:</strong> ${why}</p>
          </div>
          <table>
            <thead><tr><th>${t('Before')}</th><th>${t('Written Off')}</th><th>${t('After')}</th></tr></thead>
            <tbody><tr><td>${amount(batch.quantity_base)}</td><td><strong>${amount(quantity)}</strong></td><td>${amount(left)}</td></tr></tbody>
          </table>`);
      }
      onClose();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4" role="group" aria-label={t('Take out')}>
      <div>
        <Label className="mb-1.5 block">{t('How much leaves the stock?')}</Label>
        <QtyInput cf={packSize} parentUnit={product.parent_unit} childUnit={product.child_unit} valueBase={quantity} onChangeBase={setQuantity} disabled={saving} />
        <p className={cn('mt-1.5 text-xs text-muted-foreground', left < 0 && 'text-destructive')}>
          {left < 0 ? t('There are only {{quantity}} in this batch', { quantity: amount(batch.quantity_base) })
            : left === 0 ? t('That is all of this batch') : t('{{quantity}} stay in stock', { quantity: amount(left) })}
        </p>
      </div>

      <div className="space-y-2">
        <p className="text-sm font-medium">{t('Why? A click on the reason takes it out.')}</p>
        <div className="flex flex-wrap gap-2">
          {expired && <Button type="button" variant="destructive" disabled={saving} onClick={() => save('expiry', t('Expired'))}>{t('Expired')}</Button>}
          <Button type="button" variant={expired ? 'outline' : 'destructive'} disabled={saving} onClick={() => save('damage', t('Damaged'))}>{t('Damaged')}</Button>
          {!expired && <Button type="button" variant="outline" disabled={saving} onClick={() => save('expiry', t('Expired'))}>{t('Expired')}</Button>}
          <Button type="button" variant="outline" disabled={saving} aria-expanded={other} onClick={() => setOther(!other)}>{t('Another reason')}</Button>
          <Button type="button" variant="ghost" disabled={saving} onClick={onClose}>{t('Cancel')}</Button>
        </div>
        {other && (
          <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); save('correction', note); }}>
            <Input autoFocus value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} disabled={saving} aria-label={t('Reason')} placeholder={t('For example: given to the clinic')} />
            <Button type="submit" disabled={saving}>{t('Take out')}</Button>
          </form>
        )}
        <label className="flex w-fit cursor-pointer items-center gap-2 text-xs text-muted-foreground">
          <input type="checkbox" checked={print} className="h-3.5 w-3.5 accent-primary"
            onChange={(e) => { setPrint(e.target.checked); localStorage.setItem(PRINT_KEY, e.target.checked ? '1' : '0'); }} />
          {t('Print a sheet about it')}
        </label>
      </div>
      {error && <p className="text-sm font-medium text-destructive" role="alert">{error}</p>}
    </div>
  );
}

/** The same in a window of its own. */
export function TakeOutDialog({ onSaved, ...props }: Omit<TakeOutProps, 'onSaved'> & { onSaved: () => void }) {
  const { t } = useTranslation();
  const saved = useBatchSaved(onSaved);
  return (
    <Dialog open onOpenChange={(open) => { if (!open) props.onClose(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('Take out of stock')}</DialogTitle>
          <DialogDescription>{props.product.name} · {t('Batch')} <bdi>{props.batch.batch_number || `#${props.batch.id}`}</bdi></DialogDescription>
        </DialogHeader>
        <TakeOut {...props} onSaved={saved} />
      </DialogContent>
    </Dialog>
  );
}

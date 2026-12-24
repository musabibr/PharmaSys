import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '@/api';
import type { Product } from '@/api/types';
import { enterGoesOn } from '@/lib/enter-next';
import { useNumberSetting } from '@/stores/settings.store';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Money } from '../../../../core/common/money';
import { BriefPrices } from '../PriceFields';
import { workOutPrices, type TypedPrices } from '../price-entry';
import { useBatchSaved } from './useBatchSaved';

interface ChangePriceProps {
  product: Product;
  onClose: () => void;
  onSaved: (text: string, undoId: string) => void;
}

/** One new price for all of a product's stock. */
export function ChangePrice({ product, onClose, onSaved }: ChangePriceProps) {
  const { t } = useTranslation();
  const markup = useNumberSetting('default_markup_percent');
  const packSize = product.conversion_factor > 1 ? product.conversion_factor : 1;
  const [typed, setTyped] = useState<TypedPrices>(() => {
    const [pack, unit] = [product.selling_price || undefined, product.selling_price_child || undefined];
    return { price: pack, unitPrice: pack && unit !== Money.divideToChild(pack, packSize) && packSize > 1 ? unit : undefined };
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const prices = workOutPrices(typed, { packSize, markup });

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (prices.price <= 0) { setError(t('What does it sell for?')); return; }
    setSaving(true);
    try {
      const { undo_id } = await api.batches.updatePricesByProduct({
        productId: product.id, sellingPriceParent: prices.price, ...(typed.unitPrice && { sellingPriceChild: typed.unitPrice }),
      });
      onSaved(t('New price saved for all batches'), undo_id);
      onClose();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
      setSaving(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} noValidate onKeyDown={enterGoesOn} className="space-y-3" aria-label={t('Change price')}>
      <div className="grid max-w-xl gap-x-6 gap-y-4" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(13rem, 1fr))' }}>
        <BriefPrices typed={typed} onChange={setTyped} rules={{ packSize, markup }} parentUnit={product.parent_unit} childUnit={product.child_unit}
          disabled={saving} withCost={false} usual={product.selling_price} />
      </div>
      <p className="text-sm text-muted-foreground">{t('The price counts for all batches, from the next sale on.')}</p>
      {error && <p className="text-sm font-medium text-destructive" role="alert">{error}</p>}
      <div className="flex gap-2">
        <Button type="submit" disabled={saving}>{t('Save the price')}</Button>
        <Button type="button" variant="outline" onClick={onClose} disabled={saving}>{t('Cancel')}</Button>
      </div>
    </form>
  );
}

/** The same in a window of its own. */
export function ChangePriceDialog({ onSaved, ...props }: Omit<ChangePriceProps, 'onSaved'> & { onSaved: () => void }) {
  const { t } = useTranslation();
  const saved = useBatchSaved(onSaved);
  return (
    <Dialog open onOpenChange={(open) => { if (!open) props.onClose(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('Change price')}</DialogTitle>
          <DialogDescription>{props.product.name}</DialogDescription>
        </DialogHeader>
        <ChangePrice {...props} onSaved={saved} />
      </DialogContent>
    </Dialog>
  );
}

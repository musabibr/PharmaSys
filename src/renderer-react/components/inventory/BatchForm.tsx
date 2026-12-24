import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Info, Loader2, Package } from 'lucide-react';
import { api } from '@/api';
import type { Batch, Product } from '@/api/types';
import { usePermission } from '@/hooks/usePermission';
import { nextBatchNumber } from '@/lib/batch-number';
import { formatCurrency, formatQuantity } from '@/lib/utils';
import { useNumberSetting } from '@/stores/settings.store';
import { Button } from '@/components/ui/button';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { ExpiryInput } from '@/components/ui/expiry-input';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { QtyInput } from '@/components/ui/qty-input';
import { Separator } from '@/components/ui/separator';
import { packPrice, unitPrice } from '../../../core/common/batch-prices';
import { isExpired } from '../../../core/common/expiry';
import { PriceFields } from './PriceFields';
import { priceInput, priceReach, typedPricesOf, workOutPrices, type TypedPrices } from './price-entry';

interface BatchFormProps {
  product: Product;
  /** The batch to edit; a new one is added without it. */
  batch?: Batch | null;
  /** How much of a new batch there is, in small units, when that is known. */
  foundQuantity?: number;
  onClose: () => void;
  onSaved: () => void;
}

/** Adds a batch to a product, or edits one. */
export function BatchForm({ product, batch, foundQuantity, onClose, onSaved }: BatchFormProps) {
  const { t } = useTranslation();
  const markup = useNumberSetting('default_markup_percent');
  // Whoever adds goods types their cost; the cost of goods in stock is for those who may see it.
  const showPrices = usePermission('inventory.view_costs') || !batch;
  const packSize = product.conversion_factor > 1 ? product.conversion_factor : 1;

  const [batchNumber, setBatchNumber] = useState(() => batch ? batch.batch_number ?? '' : nextBatchNumber());
  const [expiryDate, setExpiryDate] = useState(batch?.expiry_date ?? '');
  // In small units. A batch in stock keeps its loose ones, e.g. 105 strips of 10 a box.
  const [quantity, setQuantity] = useState(batch ? batch.quantity_base : foundQuantity ?? packSize);
  const [quantityReason, setQuantityReason] = useState('');
  const [before] = useState<TypedPrices>(() => (batch ? typedPricesOf(batch, packSize) : {}));
  const [typed, setTyped] = useState(before);
  const [replaceOwnPrices, setReplaceOwnPrices] = useState(false);
  const [otherBatches, setOtherBatches] = useState<Batch[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    api.batches.getByProduct(product.id).then(setOtherBatches).catch(() => setOtherBatches([]));
  }, [product.id]);

  const rules = {
    packSize, markup,
    now: batch ? undefined : { pack: product.selling_price, unit: product.selling_price_child },
  };
  const prices = workOutPrices(typed, rules);
  const inForce = batch
    ? { pack: packPrice(batch), unit: unitPrice(batch) }
    : { pack: product.selling_price ?? 0, unit: product.selling_price_child ?? 0 };
  const newPrice = prices.price > 0
    && (prices.price !== inForce.pack || (packSize > 1 && inForce.unit > 0 && prices.unitPrice !== inForce.unit));
  const reach = priceReach(otherBatches, batch?.id);

  // B5: a changed quantity needs an explanation.
  const quantityChanged = !!batch && quantity !== batch.quantity_base;

  function problem(): string | null {
    // Without an expiry the batch never expires.
    if (!batch && isExpired(expiryDate)) return t('Expiry date is in the past');
    if (!batch && quantity < 1) return t('Quantity must be at least 1');
    if (prices.cost <= 0) return t('Cost per base unit is required');
    if (prices.price <= 0) return t('Selling price is required');
    if (quantityChanged && !quantityReason.trim()) return t('A reason is required when changing the stock quantity');
    return null;
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const found = problem();
    setError(found ?? '');
    if (found) return;

    setSaving(true);
    try {
      if (batch) {
        await api.batches.update(batch.id, {
          version: batch.version,
          expiry_date: expiryDate,
          quantity_base: quantity,
          ...(quantityChanged && { reason: quantityReason.trim() }),
          ...(typed !== before && priceInput(prices, packSize)),
        });
        toast.success(t('Batch updated successfully'));
      } else {
        await api.batches.create({
          product_id: product.id,
          batch_number: batchNumber.trim() || undefined,
          expiry_date: expiryDate,
          quantity_base: quantity,
          ...priceInput(prices, packSize),
          replace_own_prices: replaceOwnPrices,
        });
        toast.success(t('Batch created successfully'));
      }
      onSaved();
      onClose();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
      setSaving(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !saving) onClose(); }}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Package className="h-5 w-5" />
            {batch ? t('Edit Batch') : t('Add New Batch')}
          </DialogTitle>
          <DialogDescription>{product.name}</DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="batch-number">{t('Batch Number')}</Label>
            {batch ? (
              <div className="flex gap-2">
                <p className="flex-1 rounded-md border bg-muted/50 px-3 py-2 text-sm font-medium">{batchNumber || '---'}</p>
                <div className="flex shrink-0 items-center justify-center rounded-md border bg-muted/50 px-3 py-2 text-xs text-muted-foreground" title={t('Batch Version')}>
                  v{batch.version}
                </div>
              </div>
            ) : (
              <Input
                id="batch-number"
                value={batchNumber}
                onChange={(e) => setBatchNumber(e.target.value)}
                placeholder={t('Optional')}
                disabled={saving}
              />
            )}
          </div>

          <div className="space-y-2">
            <Label htmlFor="expiry-date">{t('Expiry Date')}</Label>
            <ExpiryInput id="expiry-date" value={expiryDate} onChange={setExpiryDate} disabled={saving} />
          </div>

          <div className="space-y-2">
            <Label>{batch ? t('Stock Quantity') : <>{t('Quantity')} *</>}</Label>
            <QtyInput
              cf={packSize}
              parentUnit={product.parent_unit}
              childUnit={product.child_unit}
              valueBase={quantity}
              onChangeBase={setQuantity}
              disabled={saving}
            />
            {packSize > 1 ? (
              <p className="text-xs text-muted-foreground">
                {t('Total')}: {formatQuantity(quantity, product.parent_unit, product.child_unit, packSize)}
              </p>
            ) : batch && (
              <p className="text-xs text-muted-foreground">
                {t('Whole numbers only — adjust for physical count corrections')}
              </p>
            )}
          </div>

          {quantityChanged && (
            <div className="space-y-2">
              <Label htmlFor="quantity-reason">{t('Reason for quantity change')} *</Label>
              <Input
                id="quantity-reason"
                value={quantityReason}
                onChange={(e) => setQuantityReason(e.target.value)}
                placeholder={t('e.g. physical recount, damaged stock found...')}
                disabled={saving}
              />
            </div>
          )}

          {showPrices && (
            <>
              <Separator />
              <PriceFields
                typed={typed}
                onChange={setTyped}
                rules={rules}
                parentUnit={product.parent_unit}
                childUnit={product.child_unit}
                disabled={saving}
                canLink
              />
            </>
          )}

          {newPrice && (reach.following > 0 || reach.own > 0 || batch) && (
            <div className="space-y-2 rounded-lg border border-blue-200 bg-blue-50 p-3 text-sm text-blue-700 dark:border-blue-800 dark:bg-blue-950/20 dark:text-blue-300">
              <p className="flex gap-2">
                <Info className="mt-0.5 h-4 w-4 shrink-0" />
                <span>
                  {reach.following > 0
                    ? t('The product sells for {{price}} now. The rest of its stock changes to the new price too.', { price: formatCurrency(inForce.pack) })
                    : batch
                      ? t('Only this batch changes its price, and new deliveries leave it alone.')
                      : t('The rest of the stock keeps its price, because that was set by hand.')}
                </span>
              </p>
              {!batch && reach.own > 0 && (
                <label className="flex cursor-pointer select-none items-center gap-2">
                  <input
                    type="checkbox"
                    checked={replaceOwnPrices}
                    onChange={(e) => setReplaceOwnPrices(e.target.checked)}
                    disabled={saving}
                    className="h-4 w-4 rounded border-gray-300 accent-primary"
                  />
                  {t('Also change batches with a price set by hand: {{n}}', { n: reach.own })}
                </label>
              )}
            </div>
          )}

          {error && <p className="text-sm font-medium text-destructive" role="alert">{error}</p>}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={saving}>{t('Cancel')}</Button>
            <Button type="submit" disabled={saving}>
              {saving && <Loader2 className="me-1.5 h-4 w-4 animate-spin" />}
              {saving ? t('Saving...') : batch ? t('Update Batch') : t('Create Batch')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

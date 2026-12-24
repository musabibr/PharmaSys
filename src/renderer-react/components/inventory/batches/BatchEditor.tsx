import { changesOf } from '../../../../core/common/edits';
import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Info, Loader2 } from 'lucide-react';
import { api } from '@/api';
import type { Batch, Product } from '@/api/types';
import { usePermission } from '@/hooks/usePermission';
import { nextBatchNumber } from '@/lib/batch-number';
import { enterGoesOn } from '@/lib/enter-next';
import { cn, formatCurrency, formatQuantity } from '@/lib/utils';
import { useNumberSetting } from '@/stores/settings.store';
import { Button } from '@/components/ui/button';
import { ExpiryInput } from '@/components/ui/expiry-input';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { QtyInput } from '@/components/ui/qty-input';
import { packPrice, unitPrice } from '../../../../core/common/batch-prices';
import { isExpired, isNoExpiry } from '../../../../core/common/expiry';
import { BriefPrices } from '../PriceFields';
import { priceInput, priceReach, typedPricesOf, workOutPrices, type TypedPrices } from '../price-entry';
import { usualPrice } from './shelf';

export interface BatchEditorProps {
  product: Product;
  /** The batch to edit; a new one is added without it. */
  batch?: Batch | null;
  /** How much of a new batch there is, in small units, when that is known. */
  foundQuantity?: number;
  /** The product's batches, when the screen has them already. */
  siblings?: Batch[];
  onClose: () => void;
  onSaved: (text: string, undoId: string) => void;
}

/** The form that adds a batch to a product, or edits one. */
export function BatchEditor(props: BatchEditorProps) {
  const [loaded, setLoaded] = useState<Batch[]>();
  const { product, siblings } = props;
  useEffect(() => {
    if (!siblings) api.batches.getByProduct(product.id).then(setLoaded, () => setLoaded([]));
  }, [product.id, siblings]);
  const batches = siblings ?? loaded;
  return batches ? <Editor {...props} siblings={batches} /> : <Loader2 className="mx-auto my-8 h-6 w-6 animate-spin text-muted-foreground" />;
}

function Editor({ product, batch: opened, foundQuantity, siblings, onClose, onSaved }: BatchEditorProps & { siblings: Batch[] }) {
  const { t } = useTranslation();
  const [batch] = useState(opened); // a sale at another till must not look like a change made here
  const markup = useNumberSetting('default_markup_percent');
  const canViewCosts = usePermission('inventory.view_costs');
  const packSize = product.conversion_factor > 1 ? product.conversion_factor : 1;
  const [others] = useState(siblings); // as they were when the form was opened
  const last = others.reduce<Batch | undefined>((a, b) => (b.cost_per_parent > 0 && (!a || b.id > a.id) ? b : a), undefined);

  const [batchNumber, setBatchNumber] = useState(() => (batch ? batch.batch_number ?? '' : nextBatchNumber()));
  const [expiry, setExpiry] = useState(batch && !isNoExpiry(batch.expiry_date) ? batch.expiry_date : '');
  const [never, setNever] = useState(batch ? isNoExpiry(batch.expiry_date) : !product.requires_expiry);
  // In small units. A batch in stock keeps its loose ones, e.g. 105 strips of 10 a box.
  const [quantity, setQuantity] = useState(batch ? batch.quantity_base : foundQuantity ?? 0);
  const [reason, setReason] = useState('');
  const [ownReason, setOwnReason] = useState(false);
  const [before] = useState<TypedPrices>(() => (batch ? typedPricesOf(batch, packSize) : { cost: last?.cost_per_parent }));
  const [typed, setTyped] = useState(before);
  // What the last delivery cost is a good guess, but only shown to those who may see it.
  const [pricesOpen, setPricesOpen] = useState(!!batch || !last);
  const [replaceOwnPrices, setReplaceOwnPrices] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const rules = { packSize, markup, now: batch ? undefined : { pack: product.selling_price, unit: product.selling_price_child } };
  const prices = workOutPrices(typed, rules);
  const inForce = { pack: product.selling_price ?? 0, unit: product.selling_price_child ?? 0 };
  const newPrice = !batch && prices.price > 0
    && (prices.price !== inForce.pack || (packSize > 1 && inForce.unit > 0 && prices.unitPrice !== inForce.unit));
  const reach = priceReach(others);
  const withCost = canViewCosts || !batch;
  const amount = (base: number) => formatQuantity(base, product.parent_unit, product.child_unit, packSize);
  const onShelf = others.reduce((sum, b) => sum + b.quantity_base, 0);

  // B5: a changed quantity needs an explanation.
  const quantityChanged = !!batch && quantity !== batch.quantity_base;

  function openPrices() {
    if (!canViewCosts) setTyped((now) => ({ ...now, cost: undefined }));
    setPricesOpen(true);
  }

  function problem(): string | null {
    if (!never && !expiry) return t('Type the expiry date, or tick that it has none');
    if (!batch && !never && isExpired(expiry)) return t('Expiry date is in the past');
    if (!batch && quantity < 1) return t('How many are you adding?');
    if (withCost && prices.cost <= 0) return t('What did it cost?');
    if (prices.price <= 0) return t('What does it sell for?');
    if (quantityChanged && !reason.trim()) return t('Say why the quantity changes');
    return null;
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const found = problem();
    setError(found ?? '');
    if (found) return;

    const expiryDate = never ? '' : expiry;
    setSaving(true);
    try {
      if (batch) {
        const wasNever = isNoExpiry(batch.expiry_date);
        const { cost_per_parent, cost_per_child, ...selling } = priceInput(prices, packSize);
        const change = {
          ...(batchNumber.trim() !== (batch.batch_number ?? '') && { batch_number: batchNumber.trim() }),
          ...((never !== wasNever || (!never && expiry !== batch.expiry_date)) && { expiry_date: expiryDate }),
          ...(quantityChanged && { quantity_base: quantity, reason: reason.trim() }),
          ...(typed !== before && { ...selling, ...(withCost && { cost_per_parent, cost_per_child }), only_this_batch: true }),
        };
        if (Object.keys(change).length === 0) { onClose(); return; }
        const saved = await api.batches.update(batch.id, { ...change, before: changesOf(batch, change)?.before });
        onSaved(t('Batch changed. The old values stay in the log.'), saved.undo_id);
      } else {
        const saved = await api.batches.create({
          product_id: product.id,
          batch_number: batchNumber.trim() || undefined,
          expiry_date: expiryDate,
          quantity_base: quantity,
          ...priceInput(prices, packSize),
          replace_own_prices: replaceOwnPrices,
        });
        onSaved(t('Batch added: {{quantity}}', { quantity: amount(quantity) }), saved.undo_id);
      }
      onClose();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
      setSaving(false);
    }
  }

  const reasons = [t('Counted again'), t('It was typed wrong')];

  return (
    <form onSubmit={handleSubmit} noValidate onKeyDown={enterGoesOn} className="space-y-4" aria-label={batch ? t('Edit Batch') : t('Add Batch')}>
      <div className="grid gap-x-6 gap-y-4" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(13rem, 1fr))' }}>
        <div>
          <Label htmlFor="batch-expiry" className="mb-1.5 block">{t('Expires (month/year)')}</Label>
          {never
            ? <p className="flex h-9 items-center text-sm text-muted-foreground">{t('It never expires')}</p>
            : <ExpiryInput id="batch-expiry" value={expiry} onChange={setExpiry} disabled={saving} placeholder="09/28" explain />}
          <label className="mt-1.5 flex w-fit cursor-pointer items-center gap-2 text-xs text-muted-foreground">
            <input type="checkbox" checked={never} onChange={(e) => setNever(e.target.checked)} disabled={saving} className="h-3.5 w-3.5 accent-primary" />
            {t('It has no expiry date')}
          </label>
        </div>

        <div>
          <Label className="mb-1.5 block">{t('Quantity')}</Label>
          <QtyInput cf={packSize} parentUnit={product.parent_unit} childUnit={product.child_unit} valueBase={quantity} onChangeBase={setQuantity} disabled={saving} />
          <p className="mt-1.5 text-xs text-muted-foreground">
            {batch ? (quantityChanged ? t('It was {{quantity}}', { quantity: amount(batch.quantity_base) }) : '')
              : quantity > 0 ? t('In stock after that: {{quantity}}', { quantity: amount(onShelf + quantity) }) : t('How many are you adding?')}
          </p>
        </div>

        <div>
          <Label htmlFor="batch-number" className="mb-1.5 block">{t('Batch Number')}</Label>
          <Input id="batch-number" value={batchNumber} onChange={(e) => setBatchNumber(e.target.value)} disabled={saving} maxLength={60} dir="ltr" className="rtl:text-end" />
          {!batch && <p className="mt-1.5 text-xs text-muted-foreground">{t('As printed on the pack, or leave this one')}</p>}
        </div>

        {pricesOpen ? (
          <BriefPrices typed={typed} onChange={setTyped} rules={rules} parentUnit={product.parent_unit} childUnit={product.child_unit}
            disabled={saving} withCost={withCost} usual={batch ? usualPrice(others.filter((b) => b.id !== batch.id), packPrice) : undefined} />
        ) : (
          <p className="col-span-full text-sm">
            {canViewCosts
              ? t('Cost {{cost}} and price {{price}}, as for the last delivery.', { cost: formatCurrency(prices.cost), price: formatCurrency(prices.price) })
              : t('Price {{price}}, as before.', { price: formatCurrency(prices.price) })}{' '}
            <button type="button" className="font-medium text-primary underline-offset-2 hover:underline" onClick={openPrices}>{t('Change them')}</button>
          </p>
        )}
      </div>

      {quantityChanged && (
        <div className="space-y-2" role="group" aria-label={t('Reason')}>
          <p className="text-sm font-medium">{t('Why does the quantity change?')}</p>
          <div className="flex flex-wrap gap-2">
            {reasons.map((text) => (
              <Button key={text} type="button" size="sm" variant="outline" aria-pressed={!ownReason && reason === text} disabled={saving}
                className={cn(!ownReason && reason === text && 'border-primary bg-primary/10 text-primary')}
                onClick={() => { setOwnReason(false); setReason(text); setError(''); }}>{text}</Button>
            ))}
            <Button type="button" size="sm" variant="outline" aria-pressed={ownReason} disabled={saving}
              className={cn(ownReason && 'border-primary bg-primary/10 text-primary')}
              onClick={() => { setOwnReason(true); setReason(''); }}>{t('Another reason')}</Button>
          </div>
          {ownReason && <Input autoFocus value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} disabled={saving} aria-label={t('Reason')} />}
        </div>
      )}

      {newPrice && (reach.following > 0 || reach.own > 0) && (
        <div className="space-y-2 rounded-lg border border-primary/30 bg-primary/5 p-3 text-sm">
          <p className="flex gap-2">
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
            {reach.following > 0
              ? t('The product sells for {{price}} now. The rest of its stock changes to the new price too.', { price: formatCurrency(inForce.pack) })
              : t('The rest of the stock keeps its price, because that was set by hand.')}
          </p>
          {reach.own > 0 && (
            <label className="flex cursor-pointer select-none items-center gap-2">
              <input type="checkbox" checked={replaceOwnPrices} onChange={(e) => setReplaceOwnPrices(e.target.checked)} disabled={saving} className="h-4 w-4 accent-primary" />
              {t('Also change batches with a price set by hand: {{n}}', { n: reach.own })}
            </label>
          )}
        </div>
      )}
      {batch && typed !== before && (prices.price !== packPrice(batch) || prices.unitPrice !== (packSize > 1 ? unitPrice(batch) : 0)) && (
        <p className="text-sm text-muted-foreground">{t('Only this batch changes its price. To change it for all, use "Change price".')}</p>
      )}

      {error && <p className="text-sm font-medium text-destructive" role="alert">{error}</p>}
      <div className="flex gap-2">
        <Button type="submit" disabled={saving}>
          {saving && <Loader2 className="me-1.5 h-4 w-4 animate-spin" />}{batch ? t('Save') : t('Add to stock')}
        </Button>
        <Button type="button" variant="outline" onClick={onClose} disabled={saving}>{t('Cancel')}</Button>
      </div>
    </form>
  );
}

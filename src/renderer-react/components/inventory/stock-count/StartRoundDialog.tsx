import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { api } from '@/api';
import type { CountableProduct, CountRoundDetails } from '@/api/types';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { PART_ORDER_LABELS } from '@/lib/labels';
import { cn } from '@/lib/utils';
import { LookAlikesNotice } from '../LookAlikes';
import { cutIntoParts, PART_SIZES, type PartOrder } from '../../../../core/common/count-parts';

/** Finding, counting and typing in takes about this long. */
const MINUTES_PER_PRODUCT = 0.5;

const ORDER_HINTS: Partial<Record<PartOrder, string>> = {
  category: 'Big categories are split by name',
  value: 'The important goods are done after the first days',
  walk: 'No list: scan what is in front of you',
  last: 'Follow the way you went along the shelves last time',
};

interface Props {
  /** The full count whose parts are to be cut anew; missing for a new one. */
  round?: CountRoundDetails;
  onSaved: (round: CountRoundDetails) => void;
  onClose: () => void;
}

/** How to go about counting everything: how much at a time, and in which order. */
export function StartRoundDialog({ round, onSaved, onClose }: Props) {
  const { t, i18n } = useTranslation();
  const [products, setProducts] = useState<CountableProduct[] | null>(null);
  const [error, setError] = useState('');
  const [size, setSize] = useState(round?.part_size ?? 50);
  const [order, setOrder] = useState<PartOrder>(round?.order_by ?? 'category');
  const [saving, setSaving] = useState(false);

  const load = useCallback(() => {
    api.cycleCounts.getProducts().then((all) => setProducts(all.filter((p) => p.on_hand > 0)), (err: Error) => setError(err.message));
  }, []);
  useEffect(load, [load]);

  const parts = useMemo(() => (products ? cutIntoParts(products, order, size).length : null), [products, order, size]);
  const countedBefore = products?.filter((p) => p.last_counted_at).length ?? 0;
  const orders: PartOrder[] = ['category', 'name', 'value', 'walk'];
  // The way of the last count is only known for what was in it.
  if (order === 'last' || (products && countedBefore > products.length / 2)) orders.push('last');

  const handleSave = async () => {
    setSaving(true);
    try {
      const month = new Date().toLocaleDateString(i18n.language === 'ar' ? 'ar-SD-u-nu-latn' : 'en-GB', { month: 'long', year: 'numeric' });
      const plan = { name: round?.name ?? t('Full count, {{month}}', { month }), order_by: order, part_size: size };
      onSaved(round ? await api.countRounds.change(round.id, plan) : await api.countRounds.create(plan));
    } catch (err) {
      toast.error((err as Error).message);
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !saving) onClose(); }}>
      <DialogContent className="flex max-h-[90vh] max-w-2xl flex-col">
        <DialogHeader>
          <DialogTitle>{round ? t('Change the parts') : t('Start a full count')}</DialogTitle>
          <DialogDescription>
            {round
              ? t('Only what nobody has begun yet is cut anew. Everything that is counted stays counted.')
              : t('Products in stock: {{n}}. You can sell as usual while you count, and take as many days as you need.', { n: products?.length ?? '…' })}
          </DialogDescription>
        </DialogHeader>
        <div className="-m-1 min-h-0 flex-1 space-y-5 overflow-y-auto p-1">
          {error && <p className="text-sm text-destructive">{error}</p>}
          {!round && <LookAlikesNotice counting onChange={load} />}
          <fieldset className="space-y-2">
            <legend className="mb-2 text-sm font-medium">{t('How many products at a time?')}</legend>
            <div className="flex gap-2">
              {[...new Set([...PART_SIZES, size])].sort((a, b) => a - b).map((n) => (
                <Button key={n} type="button" variant={size === n ? 'default' : 'outline'} aria-pressed={size === n} className="flex-1" onClick={() => setSize(n)}>
                  {n}
                </Button>
              ))}
            </div>
            <p className="text-sm text-muted-foreground">
              {order === 'walk' ? t('You decide when to stop.')
                : !round && parts !== null ? t('Makes {{parts}} parts of about {{minutes}} minutes each', { parts, minutes: Math.round(size * MINUTES_PER_PRODUCT) })
                : t('About {{minutes}} minutes for each part', { minutes: Math.round(size * MINUTES_PER_PRODUCT) })}
            </p>
          </fieldset>
          <fieldset>
            <legend className="mb-2 text-sm font-medium">{t('In which order?')}</legend>
            <div className="flex flex-wrap gap-2">
              {orders.map((value) => (
                <label key={value} className={cn('flex min-h-14 grow basis-64 cursor-pointer items-center gap-3 rounded-md border px-3 py-2 transition-colors',
                  order === value ? 'border-primary bg-primary/5' : 'border-muted hover:border-muted-foreground/40')}>
                  <input type="radio" name="count-order" checked={order === value} onChange={() => setOrder(value)} className="accent-primary" />
                  <span className="text-sm font-medium">
                    {t(PART_ORDER_LABELS[value])}
                    {ORDER_HINTS[value] && <span className="block text-xs font-normal text-muted-foreground">{t(ORDER_HINTS[value]!)}</span>}
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
        </div>
        <DialogFooter className="items-center">
          {!round && <p className="me-auto text-sm text-muted-foreground">{t('You can change both later.')}</p>}
          <Button variant="outline" onClick={onClose} disabled={saving}>{t('Cancel')}</Button>
          <Button onClick={handleSave} disabled={!products || saving || (!round && products.length === 0)}>{round ? t('Save') : t('Start the full count')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

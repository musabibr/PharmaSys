import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Loader2, Printer } from 'lucide-react';
import { api } from '@/api';
import type { Batch } from '@/api/types';
import { useAnyPermission, usePermission } from '@/hooks/usePermission';
import { expiryTone, howFar, soonDays, TONE_CLASS } from '@/lib/expiry-words';
import { cn, formatCurrency, formatExpiryMMYY, formatQuantity } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { stockCost } from '../../../../core/common/batch-prices';
import { printExpiry } from './reports';

interface ExpiryListProps {
  /** Goods that have expired can be taken out here, the others should be sold first. */
  expired: boolean;
  batches: Batch[];
  /** Opens a product, where the user may see it. */
  onOpen?: (productId: number) => void;
  onSaved: (text: string, undoId: string) => void;
}

/** All batches that have expired, or soon will. */
export function ExpiryList({ expired, batches, onOpen, onSaved }: ExpiryListProps) {
  const { t, i18n } = useTranslation();
  const canTakeOut = useAnyPermission(['inventory.batches.damage', 'inventory.batches.adjust']) && expired;
  const canViewCosts = usePermission('inventory.view_costs');
  const [kept, setKept] = useState<ReadonlySet<number>>(new Set()); // everything else is taken out
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const title = expired ? t('Expired goods still in stock') : t('Expires within {{count}} days', { count: soonDays() });

  const chosen = batches.filter((b) => !kept.has(b.id));
  const cost = (list: Batch[]) => list.reduce((sum, b) => sum + stockCost(b, b.conversion_factor ?? 1), 0);
  const toggle = (id: number) => setKept((now) => {
    const next = new Set(now);
    if (!next.delete(id)) next.add(id);
    return next;
  });

  async function takeOut() {
    setSaving(true);
    setError('');
    try {
      const { undo_id } = await api.inventory.takeOut(chosen.map((b) => ({ batch_id: b.id, quantity_base: b.quantity_base })), t('Expired'), 'expiry');
      onSaved(t('Batches taken out of stock: {{n}}', { n: chosen.length }), undo_id);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex h-full flex-col gap-3">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">{title}</h2>
          <p className="text-sm text-muted-foreground">
            {expired ? t('They cannot be sold. Take them off the shelf, then take them out here.') : t('Put these at the front and sell them first.')}
          </p>
        </div>
        <Button variant="outline" size="icon" disabled={batches.length === 0} title={t('Print this list')} aria-label={t('Print this list')}
          onClick={() => printExpiry(title, batches, canViewCosts, t, i18n.language)}>
          <Printer className="h-4 w-4" />
        </Button>
      </div>

      <ul className="min-h-0 flex-1 divide-y overflow-auto border-y">
        {batches.map((b) => (
          <li key={b.id} className="flex items-center gap-3 px-1 py-2.5 text-sm">
            {canTakeOut && (
              <input type="checkbox" className="h-5 w-5 shrink-0 accent-primary" checked={!kept.has(b.id)} disabled={saving} onChange={() => toggle(b.id)}
                aria-label={t('Take out {{product}}', { product: b.product_name ?? '' })} />
            )}
            <div className="min-w-0 flex-1">
              {onOpen
                ? <button type="button" className="block max-w-full truncate text-start font-medium hover:underline" onClick={() => onOpen(b.product_id)}><bdi>{b.product_name}</bdi></button>
                : <span className="block truncate font-medium"><bdi>{b.product_name}</bdi></span>}
              <span className="text-xs text-muted-foreground">{t('Batch')} <bdi>{b.batch_number || `#${b.id}`}</bdi></span>
            </div>
            <span className="w-36 shrink-0">{formatQuantity(b.quantity_base, b.parent_unit ?? '', b.child_unit ?? '', b.conversion_factor ?? 1)}</span>
            <span className={cn('w-36 shrink-0 text-end font-medium', TONE_CLASS[expiryTone(b.expiry_date)])}>
              {howFar(b.expiry_date, i18n.language)}
              <span className="block text-xs font-normal text-muted-foreground" dir="ltr">{formatExpiryMMYY(b.expiry_date)}</span>
            </span>
          </li>
        ))}
        {batches.length === 0 && (
          <li className="py-10 text-center text-sm text-success">{expired ? t('Nothing expired is left in stock.') : t('Nothing expires within {{count}} days.', { count: soonDays() })}</li>
        )}
      </ul>

      {error && <p className="text-sm font-medium text-destructive" role="alert">{error}</p>}
      {batches.length > 0 && (canTakeOut || canViewCosts) && (
        <div className="flex flex-wrap items-center gap-4">
          {canTakeOut && (
            <Button disabled={saving || chosen.length === 0} onClick={takeOut}>
              {saving && <Loader2 className="me-1.5 h-4 w-4 animate-spin" />}{t('Take the ticked batches out of stock ({{n}})', { n: chosen.length })}
            </Button>
          )}
          {canViewCosts && <span className="text-sm text-muted-foreground">{t('Cost')}: <bdi>{formatCurrency(cost(canTakeOut ? chosen : batches))}</bdi></span>}
        </div>
      )}
    </div>
  );
}

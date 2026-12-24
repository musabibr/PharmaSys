import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { ChevronDown, Plus, Printer } from 'lucide-react';
import { api } from '@/api';
import type { Batch, StockOverviewRow } from '@/api/types';
import { useAnyPermission, useIsAdmin, usePermission } from '@/hooks/usePermission';
import { expiryTone, lasts, monthName, TONE_CLASS } from '@/lib/expiry-words';
import { cn, formatCost, formatCurrency, formatQuantity, unitLabel } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { toast } from 'sonner';
import { packPrice } from '../../../../core/common/batch-prices';
import { isExpired, isNoExpiry } from '../../../../core/common/expiry';
import { MarginNote } from '../PriceFields';
import { BatchEditor } from './BatchEditor';
import { ChangePrice } from './ChangePrice';
import { printStock, worthOf } from './reports';
import { isSearched, shelfOf, usualPrice } from './shelf';
import { TakeOut } from './TakeOut';

/** Which form is open: one at a time. */
type Panel = { form: 'add' | 'price' } | { form: 'edit' | 'out'; batchId: number } | null;

/** An open form, scrolled to where all of it can be seen. */
function FormBox({ onKeyDown, children }: { onKeyDown: (e: KeyboardEvent) => void; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { box.current?.scrollIntoView({ block: 'nearest' }); }, []);
  return <div ref={box} className="rounded-lg border border-primary/30 bg-primary/5 p-4" onKeyDown={onKeyDown}>{children}</div>;
}

interface ProductBatchesProps {
  product: StockOverviewRow;
  /** Undefined while they are loading. */
  batches: Batch[] | undefined;
  /** What was searched for: a batch number points at its batch. */
  search: string;
  showCosts: boolean;
  onShowCosts: (show: boolean) => void;
  onSaved: (text: string, undoId?: string) => void;
}

/** One product: what is in stock, in the order it is sold, and everything that can be done with it. */
export function ProductBatches({ product, batches, search, showCosts, onShowCosts, onSaved }: ProductBatchesProps) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const confirm = useConfirm();
  const isAdmin = useIsAdmin();
  const canManage = usePermission('inventory.batches.manage');
  const canTakeOut = useAnyPermission(['inventory.batches.damage', 'inventory.batches.adjust']);
  const mayViewCosts = usePermission('inventory.view_costs');
  const costs = mayViewCosts && showCosts;
  const [panel, setPanel] = useState<Panel>(null);
  const [unfolded, setUnfolded] = useState(false);

  const cf = product.conversion_factor || 1;
  const pack = unitLabel(product.parent_unit, 'unit');
  const amount = (base: number) => formatQuantity(base, product.parent_unit, product.child_unit, cf);
  const inWords = (iso: string) => { const { text, values } = lasts(iso, i18n.language); return t(text, values); };
  const close = () => setPanel(null);
  const saved = (text: string, undoId: string) => { setPanel(null); onSaved(text, undoId); };
  const { here, next, soldOut } = shelfOf(batches ?? []);
  const soldOutSearched = soldOut.some((b) => isSearched(b, product, search));
  const usual = usualPrice(batches ?? [], packPrice) ?? product.selling_price ?? 0;

  // The batch of the open form may be gone: sold out, or undone on another device.
  useEffect(() => {
    if (panel && 'batchId' in panel && batches && !batches.some((b) => b.id === panel.batchId)) setPanel(null);
  }, [batches, panel]);

  const escape = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && !e.defaultPrevented) { e.stopPropagation(); close(); }
  };
  const form = (content: ReactNode) => <FormBox onKeyDown={escape}>{content}</FormBox>;
  const toggle = (wanted: Exclude<Panel, null>) => setPanel(JSON.stringify(panel) === JSON.stringify(wanted) ? null : wanted);

  async function putOnSale(batch: Batch) {
    try {
      const { undo_id } = await api.batches.update(batch.id, { status: 'active', before: { status: batch.status } });
      onSaved(t('The batch is on sale again'), undo_id);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  }

  async function remove(batch: Batch) {
    const yes = await confirm({
      title: t('Delete this empty batch?'), description: t('This works only for a batch that was never sold from, counted or adjusted.'),
      confirmLabel: t('Delete'), destructive: true,
    });
    if (!yes) return;
    try {
      const { errors } = await api.batches.bulkDelete([batch.id]);
      if (errors.length) toast.error(errors[0].reason);
      else onSaved(t('Batch deleted'));
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  }

  const fact = (label: string, value: ReactNode, className?: string) => (
    <div className="min-w-[9rem] flex-1 rounded-lg bg-muted/60 px-3 py-2">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={cn('font-semibold', className)}>{value}</p>
    </div>
  );
  const worth = worthOf(here, cf);

  return (
    <div className="space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold"><bdi>{product.name}</bdi></h2>
          <p className="text-sm text-muted-foreground">
            {[product.category_name, cf > 1 && `1 ${pack} = ${cf} ${unitLabel(product.child_unit, 'unit')}`].filter(Boolean).join(' · ')}
          </p>
        </div>
        <div className="flex shrink-0 gap-2">
          <Button variant="ghost" size="sm" onClick={() => navigate(`/inventory/product/${product.id}`)}>{t('Sales and history')}</Button>
          <Button variant="outline" size="icon" className="h-8 w-8" disabled={here.length === 0} title={t('Print this list')} aria-label={t('Print this list')}
            onClick={() => printStock(product, here, costs, t, i18n.language)}><Printer className="h-4 w-4" /></Button>
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        {fact(t('On hand'), product.on_shelf > 0 ? amount(product.on_shelf) : t('nothing'))}
        {fact(t('Price per {{unit}}', { unit: pack }), formatCurrency(product.selling_price ?? 0))}
        {fact(t('Next to expire'), product.next_expiry && !isNoExpiry(product.next_expiry) ? inWords(product.next_expiry) : '–',
          product.next_expiry ? TONE_CLASS[expiryTone(product.next_expiry)] : undefined)}
        {costs && fact(t('Cost Value'), formatCurrency(worth.cost))}
        {costs && fact(t('Retail Value'), formatCurrency(worth.retail))}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {canManage && (
          <>
            <Button aria-expanded={panel?.form === 'add'} onClick={() => toggle({ form: 'add' })}><Plus className="me-1.5 h-4 w-4" />{t('Add Batch')}</Button>
            <Button variant="outline" aria-expanded={panel?.form === 'price'} disabled={!next} onClick={() => toggle({ form: 'price' })}>{t('Change price')}</Button>
          </>
        )}
        {mayViewCosts && <Button variant="ghost" className="ms-auto" aria-pressed={showCosts} onClick={() => onShowCosts(!showCosts)}>{showCosts ? t('Hide costs') : t('Show costs')}</Button>}
      </div>
      {panel?.form === 'add' && batches && form(<BatchEditor product={product} siblings={batches} onClose={close} onSaved={saved} />)}
      {panel?.form === 'price' && form(<ChangePrice product={product} onClose={close} onSaved={saved} />)}

      {!batches && <><Skeleton className="h-20 w-full" /><Skeleton className="h-20 w-full" /></>}
      {batches && here.length === 0 && <p className="py-8 text-center text-sm text-muted-foreground">{t('Nothing of this product is in stock.')}</p>}

      {here.map((b) => {
        const expired = isExpired(b.expiry_date);
        const aside = b.status === 'quarantine' && !expired;
        const own = packPrice(b) !== usual;
        const open = panel && 'batchId' in panel && panel.batchId === b.id ? panel.form : null;
        return (
          <article key={b.id} className={cn('space-y-3 rounded-lg border p-3',
            b === next && 'border-s-4 border-s-primary', expired && 'border-destructive/40 bg-destructive/5', isSearched(b, product, search) && 'ring-2 ring-primary')}>
            {((b === next && here.length > 1) || expired || aside) && (
              <Badge variant={expired ? 'destructive' : aside ? 'warning' : 'default'}>
                {expired ? t('Expired, not for sale') : aside ? t('Set aside, not for sale') : t('Sold first')}
              </Badge>
            )}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
              <div className="min-w-[9rem] flex-1">
                <p className="text-xs text-muted-foreground">{isNoExpiry(b.expiry_date) ? t('Expiry') : t('Expires {{month}}', { month: monthName(b.expiry_date, i18n.language) })}</p>
                <p className={cn('font-semibold', TONE_CLASS[expiryTone(b.expiry_date)])}>{isNoExpiry(b.expiry_date) ? t('Never expires') : inWords(b.expiry_date)}</p>
              </div>
              <div className="min-w-[9rem] flex-1">
                <p className="text-xs text-muted-foreground">{t('Batch')} <bdi>{b.batch_number || `#${b.id}`}</bdi></p>
                <p className="font-semibold">{amount(b.quantity_base)}</p>
              </div>
              <div className="min-w-[9rem] flex-1">
                <p className="text-xs text-muted-foreground">{own ? t('Price, this batch only') : t('Price')}</p>
                <p className="font-semibold">{formatCurrency(packPrice(b))}</p>
              </div>
              {costs && (
                <div className="min-w-[9rem] flex-1">
                  <p className="text-xs text-muted-foreground">{t('Cost')}</p>
                  <p className="font-semibold">{formatCost(b.cost_per_parent)}</p>
                </div>
              )}
              <div className="flex gap-2">
                {canManage && aside && <Button size="sm" variant="outline" onClick={() => putOnSale(b)}>{t('Put on sale')}</Button>}
                {canManage && <Button size="sm" variant="outline" aria-expanded={open === 'edit'} onClick={() => toggle({ form: 'edit', batchId: b.id })}>{t('Edit')}</Button>}
                {canTakeOut && <Button size="sm" variant={expired ? 'destructive' : 'outline'} aria-expanded={open === 'out'} onClick={() => toggle({ form: 'out', batchId: b.id })}>{t('Take out')}</Button>}
              </div>
            </div>
            {costs && <MarginNote className="text-xs" cost={b.cost_per_parent} price={packPrice(b)} usual={0} unit={pack} />}
            {open === 'edit' && batches && form(<BatchEditor product={product} batch={b} siblings={batches} onClose={close} onSaved={saved} />)}
            {open === 'out' && form(<TakeOut product={product} batch={b} onClose={close} onSaved={saved} />)}
          </article>
        );
      })}

      {soldOut.length > 0 && (
        <div>
          <Button variant="ghost" size="sm" className="text-muted-foreground" aria-expanded={unfolded || soldOutSearched} onClick={() => setUnfolded(!unfolded)}>
            <ChevronDown className={cn('me-1.5 h-4 w-4 transition-transform', (unfolded || soldOutSearched) && 'rotate-180')} />{t('Sold-out batches ({{n}})', { n: soldOut.length })}
          </Button>
          {(unfolded || soldOutSearched) && (
            <ul className="divide-y rounded-lg border text-sm">
              {soldOut.map((b) => (
                <li key={b.id} className={cn('space-y-3 px-3 py-2', isSearched(b, product, search) && 'bg-primary/10')}>
                  <div className="flex flex-wrap items-center gap-4">
                    <span className="min-w-[9rem] flex-1"><bdi>{b.batch_number || `#${b.id}`}</bdi></span>
                    <span className="flex-1 text-muted-foreground">{isNoExpiry(b.expiry_date) ? t('Never expires') : t('Expires {{month}}', { month: monthName(b.expiry_date, i18n.language) })}</span>
                    {canManage && <Button size="sm" variant="ghost" className="h-7" onClick={() => toggle({ form: 'edit', batchId: b.id })}>{t('Edit')}</Button>}
                    {isAdmin && <Button size="sm" variant="ghost" className="h-7 text-destructive" onClick={() => remove(b)}>{t('Delete')}</Button>}
                  </div>
                  {panel?.form === 'edit' && panel.batchId === b.id && batches && form(<BatchEditor product={product} batch={b} siblings={batches} onClose={close} onSaved={saved} />)}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

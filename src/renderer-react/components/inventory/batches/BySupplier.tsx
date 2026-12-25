import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { MessageSquareText, Undo2 } from 'lucide-react';
import { api } from '@/api';
import type { SupplierReturns } from '@/api/types';
import { useLiveRefresh } from '@/hooks/useLiveRefresh';
import { useAnyPermission } from '@/hooks/usePermission';
import { expiryTone, howFar, TONE_CLASS } from '@/lib/expiry-words';
import { cn, formatAmount, formatQuantity, isolated } from '@/lib/utils';
import { monthText } from '@/lib/when';
import { PRODUCTS_CHANGED } from '@/stores/products.store';
import { Button } from '@/components/ui/button';
import { Choice } from '@/components/ui/choice';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { ReturnMessage } from './ReturnMessage';
import { findSuppliers, invoiceText, keyOf, MONTHS, productsIn, toTakeOut, worthOf } from './returns';
import { REASONS } from '../../../../core/common/stock-check';

const REFRESH_SECONDS = 60;
const GRID = 'grid grid-cols-[1.5rem_2rem_minmax(0,1fr)_9rem_6.5rem_10rem_5.5rem] items-center gap-3 px-3';

interface BySupplierProps {
  search: string;
  /** The search and the chips above the list of suppliers. */
  children: React.ReactNode;
  onOpen?: (productId: number) => void;
  onSaved: (text: string, undoId: string) => void;
}

/** What expires soon, by the supplier it came from: ask him to take it back, and take it out of stock when he did. */
export function BySupplier({ search, children, onOpen, onSaved }: BySupplierProps) {
  const { t, i18n } = useTranslation();
  const confirm = useConfirm();
  const canTakeOut = useAnyPermission(['inventory.batches.damage', 'inventory.batches.adjust']);
  const [months, setMonths] = useState(3);
  const [list, setList] = useState<SupplierReturns[]>();
  const [chosenId, setChosenId] = useState<number | null>();
  const [off, setOff] = useState<ReadonlySet<string>>(new Set()); // everything else is ticked
  const [isWriting, setWriting] = useState(false);
  const [isSaving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const latest = useRef(0);

  const load = useCallback(async () => {
    const mine = ++latest.current;
    try {
      const next = await api.batches.getReturns(months);
      if (mine === latest.current) { setList(next); setError(''); }
    } catch (err) {
      if (mine === latest.current) setError(err instanceof Error ? err.message : String(err));
    }
  }, [months]);
  useEffect(() => { void load(); }, [load]);
  useLiveRefresh(() => void load(), REFRESH_SECONDS, true);
  // Also when something is undone.
  useEffect(() => {
    const refresh = () => void load();
    window.addEventListener(PRODUCTS_CHANGED, refresh);
    return () => window.removeEventListener(PRODUCTS_CHANGED, refresh);
  }, [load]);

  const found = findSuppliers(list ?? [], search);
  // One who has nothing left is not followed by the next: his goods would be ticked already.
  const supplier = chosenId === undefined ? found[0] : found.find((s) => s.supplier_id === chosenId);
  const name = supplier?.supplier_name;
  const ticked = supplier?.items.filter((item) => !off.has(keyOf(item))) ?? [];
  const showCosts = found.some((s) => s.items.some((item) => item.cost !== undefined));
  const toggle = (key: string) => setOff((now) => {
    const next = new Set(now);
    if (!next.delete(key)) next.add(key);
    return next;
  });
  const tickAll = () => setOff((now) => {
    const here = new Set(supplier?.items.map(keyOf));
    const others = [...now].filter((key) => !here.has(key));
    return new Set(ticked.length > 0 ? [...others, ...here] : others);
  });

  async function giveBack() {
    if (!name) return;
    setChosenId(supplier.supplier_id);
    const isSure = await confirm({
      title: t('Did {{name}} take these goods?', { name: isolated(name) }),
      description: `${t('Products that leave the stock: {{count}}', { count: productsIn(ticked) })}\n\n${t('It does not count as damage or as a loss. What you owe them stays as it is.')}`,
      confirmLabel: t('Yes, take them out of stock'), cancelLabel: t('No'),
    });
    if (!isSure) return;
    setSaving(true);
    try {
      const { undo_id } = await api.inventory.takeOut(toTakeOut(ticked), REASONS.givenBack(name), 'correction');
      setError('');
      onSaved(t('Given back to {{name}}: {{count}}', { name: isolated(name), count: productsIn(ticked) }), undo_id);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      void api.batches.getReturns(months).then(setList, () => { /* the message above says it */ });
    }
    setSaving(false);
  }

  return (
    <div className="flex h-full min-h-0 gap-4 pt-3">
      <div className="flex w-[19rem] shrink-0 flex-col gap-2.5">
        {children}
        <div className="flex items-center gap-1.5 text-sm" role="group" aria-label={t('Expires within')}>
          {t('Expires within')}{MONTHS.map((n) => <Choice key={n} className="min-w-10" chosen={months === n} onClick={() => setMonths(n)}>{n}</Choice>)}{t('months')}
        </div>
        <ul className="min-h-0 flex-1 space-y-0.5 overflow-auto">
          {found.map((s) => (
            <li key={s.supplier_id}>
              <button type="button" aria-pressed={s === supplier} onClick={() => setChosenId(s.supplier_id)}
                className={cn('w-full rounded-md px-2.5 py-2 text-start text-sm hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', s === supplier && 'bg-primary/10 hover:bg-primary/10')}>
                <span className="block truncate font-medium">{s.supplier_name ? <bdi>{s.supplier_name}</bdi> : t('Not known who sold it')}</span>
                <span className="flex justify-between gap-2 text-xs text-muted-foreground">
                  <span>{t('Products: {{count}}', { count: productsIn(s.items) })}</span>{showCosts && <span className="tabular-nums">{t('{{amount}} SDG', { amount: formatAmount(worthOf(s.items)) })}</span>}
                </span>
              </button>
            </li>
          ))}
          {list && found.length === 0 && <li className="px-2.5 py-6 text-center text-sm text-muted-foreground">{t('Nothing here')}</li>}
        </ul>
      </div>

      <div className="flex min-w-0 flex-1 flex-col gap-3 pb-2">
        {error && <p role="alert" className="text-sm font-medium text-destructive">{error} <button type="button" className="underline" onClick={() => void load()}>{t('Try again')}</button></p>}
        {!list ? !error && <Skeleton className="h-64 w-full" /> : !supplier ? (
          <p className={cn('py-16 text-center text-sm', list.length > 0 ? 'text-muted-foreground' : 'text-success')}>{list.length > 0 ? t('Choose a supplier on the list.') : t('Nothing expires in this time.')}</p>
        ) : (
          <>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 className="truncate text-lg font-semibold">{name ? <bdi>{name}</bdi> : t('Not known who sold it')}</h2>
                <p className="text-sm text-muted-foreground">{name ? t('Ask whether they take them back or exchange them, before they expire.') : t('These goods are on no invoice with a supplier.')}</p>
              </div>
              {name && <Button className="h-11 shrink-0 gap-1.5" disabled={ticked.length === 0} onClick={() => setWriting(true)}><MessageSquareText className="h-4 w-4" />{t('Message to the supplier')}</Button>}
            </div>

            <div className="flex min-h-0 flex-1 flex-col">
              <div className={cn(GRID, 'h-9 shrink-0 rounded-t-md border bg-muted/60 text-xs font-medium text-muted-foreground')}>
                {name ? <input type="checkbox" className="h-5 w-5 accent-primary" aria-label={t('Tick all')} checked={ticked.length === supplier.items.length} onChange={tickAll}
                  ref={(field) => { if (field) field.indeterminate = ticked.length > 0 && ticked.length < supplier.items.length; }} /> : <span />}
                <span>#</span><span>{t('Product')}</span><span>{t('Quantity')}</span><span>{t('Expires')}</span><span>{name && t('Invoice')}</span><span className="text-end">{showCosts && t('Cost')}</span>
              </div>
              <ol className="min-h-0 flex-1 divide-y overflow-auto rounded-b-md border border-t-0">
                {supplier.items.map((item, i) => {
                  const key = keyOf(item);
                  return (
                    <li key={key} className={cn(GRID, 'min-h-[3.25rem] py-1.5 text-sm', name && off.has(key) && 'opacity-55')}>
                      {name ? <input type="checkbox" className="h-5 w-5 accent-primary" aria-label={item.product_name} checked={!off.has(key)} disabled={isSaving} onChange={() => toggle(key)} /> : <span />}
                      <span className="text-muted-foreground tabular-nums">{i + 1}</span>
                      <span className="min-w-0">
                        {onOpen
                          ? <button type="button" className="line-clamp-2 text-start font-medium leading-tight hover:underline" onClick={() => onOpen(item.product_id)}><bdi>{item.product_name}</bdi></button>
                          : <span className="line-clamp-2 font-medium leading-tight"><bdi>{item.product_name}</bdi></span>}
                      </span>
                      <span>{formatQuantity(item.quantity_base, item.parent_unit, item.child_unit, item.conversion_factor)}</span>
                      <span className={cn('font-medium tabular-nums', TONE_CLASS[expiryTone(item.expiry_date)])}>{monthText(item.expiry_date)}<span className="block text-xs font-normal text-muted-foreground">{howFar(item.expiry_date, i18n.language)}</span></span>
                      <span className="break-words text-xs text-muted-foreground">{invoiceText(item)}</span>
                      <span className="text-end tabular-nums">{item.cost !== undefined && formatAmount(item.cost)}</span>
                    </li>
                  );
                })}
              </ol>
            </div>

            {name && (
              <div className="flex min-h-11 items-center gap-3 text-sm">
                <span className="min-w-0 flex-1">
                  <b>{t('Ticked: {{count}}', { count: ticked.length })}</b>{showCosts && <span className="text-muted-foreground"> · {t('they have cost {{amount}} SDG', { amount: formatAmount(worthOf(ticked)) })}</span>}
                </span>
                {canTakeOut && <Button variant="outline" className="h-11 gap-1.5" disabled={isSaving || ticked.length === 0} onClick={() => void giveBack()}><Undo2 className="h-4 w-4" />{t('They took them back')}</Button>}
              </div>
            )}
          </>
        )}
      </div>
      {isWriting && name && <ReturnMessage supplier={name} items={ticked} onClose={() => setWriting(false)} />}
    </div>
  );
}

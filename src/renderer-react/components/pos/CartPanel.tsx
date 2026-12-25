import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CircleAlert, CircleCheck, PauseCircle, Receipt, Trash2, Undo2, X } from 'lucide-react';
import { useAnyPermission, usePermission } from '@/hooks/usePermission';
import { usePrinting } from '@/lib/print-receipt';
import { cn, formatAmount, isolated } from '@/lib/utils';
import { useAuthStore } from '@/stores/auth.store';
import { useCartStore } from '@/stores/cart.store';
import { PrintReceipt } from '@/components/receipt-printer/PrintReceipt';
import { Button } from '@/components/ui/button';
import { shortNumber } from '../../../core/common/receipt-code';
import { CartLine } from './CartLine';
import { PayPanel, type PayPanelHandle } from './PayPanel';
import type { LastSale, TillNotice, useTill } from './useTill';

/** With more products than this, only one of them shows its buttons. */
const SHORT = 5;

interface CartPanelProps {
  till: ReturnType<typeof useTill>;
  shiftOpen: boolean;
  onOpenShift: () => void;
  onShowHeld: () => void;
  onGoodsBack: (receipt: string) => void;
  /** Back to the search. */
  onLeave: () => void;
  pay: React.Ref<PayPanelHandle>;
}

/** The goods of one customer, and below them how they are paid. */
export function CartPanel({ till, shiftOpen, onOpenShift, onShowHeld, onGoodsBack, onLeave, pay }: CartPanelProps) {
  const { t } = useTranslation();
  const id = useCartStore((s) => s.id);
  const items = useCartStore((s) => s.items);
  const customer = useCartStore((s) => s.extras.customer);
  const touched = useCartStore((s) => s.touched);
  const mayDiscount = usePermission('pos.discounts');
  const mayHold = usePermission('pos.held_sales');
  const isEmpty = items.length === 0;

  // The line that was added last is seen and can be changed, however long the cart is.
  const lines = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(touched);
  useEffect(() => { setOpen(touched); }, [touched, items.length]);
  useEffect(() => {
    const box = lines.current!;
    // Paying takes room from the goods, too.
    const watch = new ResizeObserver(() => box.querySelector(`[data-line="${open}"]`)?.scrollIntoView({ block: 'nearest' }));
    watch.observe(box);
    return () => watch.disconnect();
  }, [open, items.length]);

  return (
    <section aria-label={t('Cart')} className="flex h-full flex-col overflow-hidden rounded-lg border bg-card text-card-foreground shadow-sm">
      <div className="flex h-11 shrink-0 items-center gap-2 border-b px-3">
        <h2 className="text-base font-semibold">{t('Cart')}</h2>
        {!isEmpty && <span className="truncate-name min-w-0 text-xs text-muted-foreground">{customer || t('Products: {{count}}', { count: items.length })}</span>}
        <span className="ms-auto flex shrink-0">
          {!isEmpty && <Button type="button" variant="ghost" size="sm" className="px-2 text-muted-foreground hover:text-destructive" onClick={till.clear}><Trash2 className="me-1.5 h-3.5 w-3.5" />{t('Clear')}</Button>}
          {mayHold && <Button type="button" variant="ghost" size="sm" className="px-2 text-muted-foreground" onClick={onShowHeld}><PauseCircle className="me-1.5 h-3.5 w-3.5" />{t('Held Sales')}</Button>}
        </span>
      </div>
      <NotPrinted last={till.last?.sale.id} />
      {till.last && <SoldLast last={till.last} onUndo={till.takeBack} />}

      <div ref={lines} className="min-h-0 flex-1 overflow-y-auto">
        {items.map((item, index) => (
          <CartLine
            key={`${item.product_id}-${index}`} item={item} index={index} mayDiscount={mayDiscount}
            isSmall={items.length > SHORT && index !== open} onOpen={setOpen}
            onQuantity={till.setQuantity} onUnit={till.setUnit} onRemove={till.remove} onLeave={onLeave}
          />
        ))}
        {isEmpty && (
          <div className="flex h-full flex-col items-center justify-center gap-1 px-6 py-8 text-center text-sm text-muted-foreground">
            <b className="font-medium text-foreground">{till.last ? t('Ready for the next customer') : t('The cart is empty')}</b>
            {!till.last && t('Scan, click a product, or type its name and press Enter')}
          </div>
        )}
      </div>

      <Told notice={till.notice} onUndo={till.undo} onGoodsBack={onGoodsBack} />
      {!isEmpty && <PayPanel key={id} handle={pay} shiftOpen={shiftOpen} onOpenShift={onOpenShift} onFinish={till.finish} onHold={mayHold ? till.hold : undefined} onLeave={onLeave} />}
    </section>
  );
}

/** What was just done, next to where it was done, with its Undo. */
function Told({ notice, onUndo, onGoodsBack }: { notice: TillNotice | null; onUndo: () => void; onGoodsBack: (receipt: string) => void }) {
  const { t } = useTranslation();
  const mayTakeBack = useAnyPermission(['finance.transactions.return', 'finance.transactions.return_own']);
  const receipt = notice?.receipt;
  const Icon = notice?.isError ? CircleAlert : receipt ? Receipt : CircleCheck;
  return (
    <div role="status">
      {notice && (
        <div className={cn('flex flex-wrap items-center gap-2 border-t px-3 py-2 text-sm', notice.isError ? 'bg-destructive/10 text-destructive' : 'bg-muted')}>
          <Icon className={cn('h-4 w-4 shrink-0', !notice.isError && !receipt && 'text-success')} />
          <span className="min-w-0 flex-1 leading-snug">{notice.text}</span>
          {notice.undo && <Button type="button" size="sm" variant="outline" className="h-8 shrink-0 gap-1.5 text-foreground" onClick={onUndo}><Undo2 className="h-3.5 w-3.5" />{t('Undo')}</Button>}
          {receipt && mayTakeBack && <Button type="button" className="min-h-9 w-full gap-1.5" onClick={() => onGoodsBack(receipt)}><Undo2 className="h-4 w-4" />{t('Goods come back')}</Button>}
        </div>
      )}
    </div>
  );
}

/** The sale that was just finished. Nothing has to be closed: the next product makes room for itself. */
function SoldLast({ last: { sale, change }, onUndo }: { last: LastSale; onUndo: () => void }) {
  const { t } = useTranslation();
  const mayVoid = usePermission('finance.transactions.void');
  // Cash that was handed out for a transfer stays handed out when the sale is cancelled.
  const mayUndo = mayVoid && !(sale.payment_method === 'bank_transfer' && change > 0);
  return (
    <div role="status" className="space-y-1.5 border-b bg-success/10 px-3 py-2.5">
      <p className="text-xs text-muted-foreground">{t('Sale {{number}} is saved', { number: isolated(sale.transaction_number) })}</p>
      <p className="text-2xl font-bold leading-tight tabular-nums text-success">
        {change > 0 ? t('Change {{amount}}', { amount: formatAmount(change) })
          : sale.payment_method === 'cash' ? t('Paid exactly')
          : sale.payment_method === 'mixed' ? t('Paid in cash and by bank')
          : t('Paid by {{bank}}', { bank: isolated(sale.bank_name ?? '') })}
      </p>
      <PrintReceipt sale={sale} withPrinter>
        {mayUndo && <Button type="button" variant="outline" className="min-h-9 gap-1.5 hover:bg-muted hover:text-foreground" onClick={onUndo}><Undo2 className="h-4 w-4" />{t('Undo')}</Button>}
      </PrintReceipt>
    </div>
  );
}

/** A receipt that failed after the next customer has begun. */
function NotPrinted({ last }: { last?: number }) {
  const { t } = useTranslation();
  const user = useAuthStore((s) => s.currentUser?.id);
  const failed = usePrinting((s) => (s.told?.isError ? s.told.sale : null));
  if (!failed || failed.id === last || failed.user_id !== user) return null;
  return (
    <div className="space-y-1.5 border-b bg-destructive/10 px-3 py-2.5">
      <p className="flex items-center text-sm font-semibold">
        {t('Receipt {{number}} was not printed', { number: isolated(shortNumber(failed.transaction_number)) })}
        <Button type="button" variant="ghost" size="icon" className="ms-auto min-h-9 min-w-9" title={t('Close')} aria-label={t('Close')} onClick={() => usePrinting.setState({ told: null })}><X className="h-4 w-4" /></Button>
      </p>
      <PrintReceipt sale={failed} />
    </div>
  );
}

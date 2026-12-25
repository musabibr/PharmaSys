import { useEffect, useImperativeHandle, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown, UserRoundPen } from 'lucide-react';
import { api } from '@/api';
import type { PaymentMethod, TransferUse } from '@/api/types';
import { usePermission } from '@/hooks/usePermission';
import type { CheckoutForm } from '@/lib/checkout';
import { cn, formatAmount, formatCurrency, isolated } from '@/lib/utils';
import { whenText } from '@/lib/when';
import { useAuthStore } from '@/stores/auth.store';
import { cartTotals, useCartStore, type CartItem } from '@/stores/cart.store';
import { useSettingsStore } from '@/stores/settings.store';
import { useShiftStore } from '@/stores/shift.store';
import { Button } from '@/components/ui/button';
import { Choice } from '@/components/ui/choice';
import { Input } from '@/components/ui/input';
import { isTransferNumber } from '../../../core/common/transfer-number';
import { likelyAmounts, NOTHING_PAID, settle, type Missing, type Payment } from './pay';
import { costOf } from './selling';

const LOOK_UP_MS = 350;
const METHODS: Array<[PaymentMethod, string]> = [['cash', 'Cash'], ['bank_transfer', 'By bank'], ['mixed', 'Both']];
const WHAT_IS_MISSING: Record<Exclude<Missing, null | 'goods'>, string> = {
  money: 'Not enough money', 'cash part': 'Type the cash part', bank: 'Choose the bank', 'transfer number': 'Type the transfer number',
};

export interface PayPanelHandle {
  /** Begins to take the money: the cursor goes to where it is typed. */
  enter: () => void;
}

interface PayPanelProps {
  shiftOpen: boolean;
  onOpenShift: () => void;
  onFinish: (shown: CartItem[], form: CheckoutForm, change: number) => Promise<void>;
  onHold?: () => void;
  /** Back to the search. */
  onLeave: () => void;
  handle: React.Ref<PayPanelHandle>;
}

/** An amount with its name above it. */
function Amount({ label, id, value, onChange, ...box }: {
  label: string; id: string; value: number; onChange: (amount: number) => void;
} & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'>) {
  return (
    <label htmlFor={id} className="min-w-0 flex-1 text-xs text-muted-foreground">
      {label}
      <Input
        id={id} type="number" min={0} step={1} value={value || ''} onChange={(e) => onChange(parseInt(e.target.value, 10) || 0)}
        className="mt-0.5 h-10 text-base font-semibold tabular-nums text-foreground" {...box}
      />
    </label>
  );
}

/** What a transfer has paid for already, while its number is typed. */
function useTransferUse(number: string, bank: string): TransferUse | null {
  const [use, setUse] = useState<TransferUse | null>(null);
  useEffect(() => {
    setUse(null);
    if (!bank || !isTransferNumber(number)) return;
    let isOld = false;
    const timer = setTimeout(async () => {
      try { const found = await api.cashExchanges.getTransferUse(number, bank); if (!isOld) setUse(found); } catch { /* it is checked again when the sale is saved */ }
    }, LOOK_UP_MS);
    return () => { isOld = true; clearTimeout(timer); };
  }, [number, bank]);
  return use;
}

/** Whether the drawer has the cash that a customer gets back for a transfer. */
function useDrawer(amount: number, mayOverride: boolean): { problem: string; blocks: boolean } {
  const { t } = useTranslation();
  const shiftId = useShiftStore((s) => s.currentShift?.id ?? null);
  const [state, setState] = useState({ problem: '', blocks: false });
  useEffect(() => {
    setState({ problem: '', blocks: false });
    if (amount <= 0) return;
    let isOld = false;
    const timer = setTimeout(async () => {
      try {
        const settings = await api.cashExchanges.getValidationSettings();
        // As an administrator it answers what is there, instead of failing.
        const drawer = await api.cashExchanges.validateCashAvailability({ amount: 0, shiftId, adminOverride: true });
        if (isOld || !settings.enabled || !shiftId || drawer.availableCash >= amount + settings.min_cash_threshold) return;
        setState({
          problem: t('The drawer has only {{amount}}', { amount: formatCurrency(drawer.availableCash) }),
          blocks: settings.mode === 'strict' && !(mayOverride && settings.allow_admin_override),
        });
      } catch { /* the server checks it again */ }
    }, LOOK_UP_MS);
    return () => { isOld = true; clearTimeout(timer); };
  }, [amount, shiftId, mayOverride, t]);
  return state;
}

/**
 * Paying, below the goods: nothing covers them and nothing has to be closed.
 * Until the money is taken it is only one row, which leaves the room to the
 * goods. Starts afresh for each cart, with the exact amount in cash.
 */
export function PayPanel({ shiftOpen, onOpenShift, onFinish, onHold, onLeave, handle }: PayPanelProps) {
  const { t } = useTranslation();
  const items = useCartStore((s) => s.items);
  const extras = useCartStore((s) => s.extras);
  const setExtras = useCartStore((s) => s.setExtras);
  const banks = useSettingsStore((s) => s.getBankConfig)().filter((bank) => bank.enabled);
  const mayTakeTransfers = usePermission('pos.bank_transfer');
  const mayDiscount = usePermission('pos.discounts');
  const maySeeCosts = usePermission('inventory.view_costs');
  const isAdmin = useAuthStore((s) => s.currentUser?.role === 'admin');

  const [isPaying, setIsPaying] = useState(false);
  const [payment, setPayment] = useState<Payment>({ ...NOTHING_PAID, bank: banks.length === 1 ? banks[0].name : '' });
  const [isMore, setIsMore] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [error, setError] = useState('');
  /** The number that pays for both, as somebody has said. */
  const [paysBoth, setPaysBoth] = useState('');
  const form = useRef<HTMLFormElement>(null);

  const { gross, net } = cartTotals(items);
  const total = Math.max(0, net - extras.discount);
  const saved = gross - total;
  const { change, short, byBank, missing } = settle(total, payment);
  const { method } = payment;
  const used = useTransferUse(method === 'cash' ? '' : payment.transfer, payment.bank);
  const isUsed = !!used && paysBoth !== payment.transfer;
  const drawer = useDrawer(method === 'bank_transfer' ? change : 0, isAdmin);
  const isBelowCost = total > 0 && total < Math.floor(costOf(items));
  const account = banks.find((bank) => bank.name === payment.bank)?.account_number;

  const noted = [extras.customer, extras.phone, extras.notes].filter(Boolean).join(' · ');

  const setPay = (patch: Partial<Payment>) => { setPayment((p) => ({ ...p, ...patch })); setError(''); };
  const box = (name: string) => form.current?.querySelector<HTMLInputElement>(`#pay-${name}`);
  const toFirst = () => {
    const first = method === 'cash' ? 'received' : method === 'mixed' && !payment.cashPart ? 'part' : payment.bank ? 'transfer' : null;
    if (first) box(first)?.focus(); else form.current?.querySelector<HTMLButtonElement>('[data-bank]')?.focus();
  };
  const enter = () => {
    if (!shiftOpen) onOpenShift();
    else if (isPaying) toFirst();
    else { setIsMore(false); setIsPaying(true); } // the goods need the room, and the row still says what was typed
  };
  useImperativeHandle(handle, () => ({ enter }));
  // The boxes are there after the next drawing.
  useEffect(() => { if (isPaying) toFirst(); }, [isPaying, method]); // eslint-disable-line react-hooks/exhaustive-deps

  function leave() {
    setIsPaying(false);
    onLeave();
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (isSending) return;
    if (!shiftOpen || !isPaying) { enter(); return; }
    if (missing === 'goods') { setError(t('The total has to be more than 0.')); return; }
    if (missing) { toFirst(); return; }
    if (isUsed || drawer.blocks) return;
    setIsSending(true);
    setError('');
    try {
      await onFinish(items, {
        paymentMethod: method, extraDiscount: extras.discount,
        cashReceived: method === 'cash' ? payment.received : undefined,
        bankAmount: method === 'mixed' ? byBank : undefined,
        bankReceived: method === 'bank_transfer' ? payment.received : undefined,
        bankName: payment.bank, referenceNumber: payment.transfer, transferConfirmed: paysBoth === payment.transfer && !!paysBoth,
        customerName: extras.customer, customerPhone: extras.phone, notes: extras.notes,
        adminOverride: isAdmin && !!drawer.problem,
      }, change);
    } catch (err) {
      const isConflict = (err as { code?: string }).code === 'CONFLICT';
      setError(isConflict ? t('Another till has just sold some of this. Look at the quantities and try again.') : (err as Error).message);
      setIsSending(false);
    }
  }

  const whatNext = !shiftOpen ? t('Open Shift')
    : !isPaying ? t('Pay')
    : isUsed ? t('Used before')
    : drawer.blocks ? t('Not enough cash in the drawer')
    : missing === 'cash part' && payment.cashPart ? t('Cash: less than {{amount}}', { amount: formatAmount(total) })
    : missing && missing !== 'goods' ? t(WHAT_IS_MISSING[missing])
    : t('Finish');
  const isReady = shiftOpen && (!isPaying || (!missing && !isUsed && !drawer.blocks));

  return (
    <form ref={form} onSubmit={submit} onKeyDown={(e) => { if (e.key === 'Escape') leave(); }} noValidate className="space-y-2 border-t px-3 py-2.5">
      {saved > 0 && (
        <dl className="space-y-0.5 text-sm tabular-nums text-muted-foreground">
          <div className="flex justify-between"><dt>{t('Subtotal')}</dt><dd>{formatAmount(gross)}</dd></div>
          <div className="flex justify-between"><dt>{t('Discount')}</dt><dd dir="ltr">−{formatAmount(saved)}</dd></div>
        </dl>
      )}
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-sm font-medium text-muted-foreground">{t('Total')}</span>
        <span className="text-2xl font-bold leading-none tabular-nums">{formatCurrency(total)}</span>
      </div>

      {isBelowCost && (
        <p role="status" className="rounded-md bg-destructive/10 px-2.5 py-1.5 text-xs text-destructive">
          <b>{t('Below cost.')}</b> {maySeeCosts
            ? t('These goods were bought for {{amount}}.', { amount: formatAmount(costOf(items)) })
            : t('The shop has paid more for these goods. Ask the owner if you are not sure.')}
        </p>
      )}

      <button type="button" data-tour="pos-extras" aria-expanded={isMore} onClick={() => setIsMore(!isMore)}
        className="flex min-h-9 w-full items-center gap-2 rounded-md border border-dashed px-2.5 text-start text-sm hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <UserRoundPen className="h-4 w-4 shrink-0 text-muted-foreground" />
        <span className={cn('min-w-0 flex-1 truncate', noted ? 'font-medium' : 'text-muted-foreground')}>{noted || (mayDiscount ? t('Customer, discount, note') : t('Customer, note'))}</span>
        <ChevronDown className={cn('h-4 w-4 shrink-0 text-muted-foreground transition-transform', isMore && 'rotate-180')} />
      </button>
      {isMore && (
        <div className="flex flex-wrap gap-2 [&>label]:basis-[calc(50%-0.25rem)]">
          {mayDiscount && <Amount id="pay-discount" label={t('Discount on everything')} value={extras.discount} max={net} onChange={(discount) => setExtras({ discount })} />}
          {([['customer', 'Customer'], ['phone', 'Phone'], ['notes', 'Notes']] as const).map(([field, label]) => (
            <label key={field} className="min-w-0 flex-1 text-xs text-muted-foreground">
              {t(label)}
              <Input value={extras[field]} autoComplete="off" onChange={(e) => setExtras({ [field]: e.target.value })} className="mt-0.5 h-10 text-foreground" />
            </label>
          ))}
        </div>
      )}

      {isPaying && (
        <>
          {mayTakeTransfers && (
            <div role="group" aria-label={t('Payment Method')} className="flex gap-1.5">
              {METHODS.map(([value, label]) => <Choice key={value} chosen={method === value} onClick={() => setPay({ method: value })} className="flex-1 basis-0">{t(label)}</Choice>)}
            </div>
          )}

          {method === 'cash' ? (
            <div className="flex gap-1.5">
              <Choice chosen={!payment.received} onClick={() => setPay({ received: 0 })} className="shrink-0">{t('Exact')}</Choice>
              {likelyAmounts(total).map((amount) => (
                <Choice key={amount} chosen={payment.received === amount} onClick={() => setPay({ received: amount })} className="flex-1 px-1">{formatAmount(amount)}</Choice>
              ))}
            </div>
          ) : (
            <>
              {banks.length > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {banks.map((bank) => (
                    <Choice key={bank.id || bank.name} data-bank="" chosen={payment.bank === bank.name} className="max-w-full flex-auto truncate px-1.5 text-[13px]"
                      onClick={() => { setPay({ bank: bank.name }); box(method === 'mixed' && !payment.cashPart ? 'part' : 'transfer')?.focus(); }}>
                      {bank.name}
                    </Choice>
                  ))}
                </div>
              ) : <Input data-bank="" value={payment.bank} aria-label={t('Bank Name')} placeholder={t('Bank Name')} onChange={(e) => setPay({ bank: e.target.value })} />}
              {account && (
                <p className="flex flex-wrap items-baseline justify-between gap-x-2 rounded-md bg-muted px-2.5 py-1.5 text-xs text-muted-foreground">
                  {t('The customer sends it to')} <bdi className="select-text text-base font-bold tracking-wide text-foreground">{account}</bdi>
                </p>
              )}
            </>
          )}

          {method === 'cash' ? (
            <div className="flex items-end gap-2">
              <Amount id="pay-received" label={t('Received')} value={payment.received} placeholder={formatAmount(total)} onChange={(received) => setPay({ received })} />
              <div className="min-w-0 flex-1 pb-0.5 text-end" aria-live="polite">
                <div className="text-xs text-muted-foreground">{short > 0 ? t('Still missing') : t('Change')}</div>
                <div className={cn('text-2xl font-bold leading-8 tabular-nums', short > 0 ? 'text-destructive' : 'text-success')}>{formatAmount(short || change)}</div>
              </div>
            </div>
          ) : (
            <>
              <div className="flex items-end gap-2">
                {method === 'mixed' && <Amount id="pay-part" label={t('Cash')} value={payment.cashPart} placeholder={`< ${formatAmount(total)}`} onChange={(cashPart) => setPay({ cashPart })} />}
                <label htmlFor="pay-transfer" className="min-w-0 flex-1 text-xs text-muted-foreground">
                  {t('Transfer number')}
                  <Input id="pay-transfer" dir="ltr" autoComplete="off" value={payment.transfer} onChange={(e) => setPay({ transfer: e.target.value })}
                    placeholder={t('from the message')} className="mt-0.5 h-10 text-base font-semibold tabular-nums text-foreground placeholder:text-xs placeholder:font-normal rtl:text-right" />
                </label>
                {method === 'bank_transfer' && <Amount id="pay-received" label={t('Arrived, if more')} value={payment.received} placeholder={formatAmount(total)} onChange={(received) => setPay({ received })} />}
              </div>
              {method === 'bank_transfer' && short > 0 && <p className="text-end text-xs font-medium text-destructive">{t('Still missing')}: {formatAmount(short)}</p>}
              {method === 'mixed' && missing !== 'cash part' && (
                <p className="flex items-baseline justify-between text-sm">{t('The rest by bank')} <b className="text-xl tabular-nums">{formatAmount(byBank)}</b></p>
              )}
              {method === 'bank_transfer' && change > 0 && (
                <p className="flex items-baseline justify-between text-sm">{t('Cash back to the customer')} <b className="text-xl tabular-nums text-success">{formatAmount(change)}</b></p>
              )}
              {drawer.problem && <p role="alert" className="rounded-md bg-destructive/10 px-2.5 py-1.5 text-xs font-medium text-destructive">{drawer.problem}</p>}
              {used && isUsed && (
                <div role="alert" className="rounded-md bg-destructive/10 px-2.5 py-1.5 text-xs text-destructive">
                  <b>{used.transaction_number
                    ? t('This transfer has already paid for sale {{number}}.', { number: isolated(used.transaction_number) })
                    : t('Cash was already handed out for this transfer.')}</b>{' '}
                  {t('{{amount}}, {{when}}. Ask to see the message again.', { amount: formatAmount(used.amount), when: isolated(whenText(used.created_at)) })}
                  <Button size="sm" variant="outline" className="mt-1.5 flex h-8 text-foreground" onClick={() => setPaysBoth(payment.transfer)} type="button">{t('It pays both')}</Button>
                </div>
              )}
            </>
          )}
        </>
      )}

      {error && <p role="alert" className="rounded-md bg-destructive/10 px-2.5 py-1.5 text-sm text-destructive">{error}</p>}

      <div className="flex gap-1.5">
        <Button type="submit" disabled={isSending} className={cn('h-11 min-w-0 flex-1 px-2 text-base', !isReady && shiftOpen && 'bg-primary/60')}>
          <span className="truncate">{isSending ? t('Saving...') : whatNext}</span>
          {isReady && !isSending && <kbd className="ms-2 rounded border border-primary-foreground/40 px-1.5 text-[11px] font-normal">Enter</kbd>}
        </Button>
        {onHold && <Button type="button" variant="outline" className="h-11 shrink-0 px-3" onClick={onHold}>{t('Hold')}</Button>}
      </div>
    </form>
  );
}

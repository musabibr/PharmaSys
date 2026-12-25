import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '@/api';
import type { Drawer, OpenInvoice, PaidFrom, SupplierPayment } from '@/api/types';
import { cn, displayInvoiceId, formatAmount, formatCurrency, isolated } from '@/lib/utils';
import { dayText } from '@/lib/when';
import { useAuthStore } from '@/stores/auth.store';
import { useSettingsStore } from '@/stores/settings.store';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Choice } from '@/components/ui/choice';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { DueDay } from './DueDay';
import { askFor, dueOf, missingFrom, openOf, spread, startWith, type Giving, type Missing } from './pay-supplier';

const SOURCES: Array<[PaidFrom, string]> = [['drawer', 'The drawer'], ['bank', 'Bank'], ['own', 'My pocket']];
const WHAT_IS_MISSING: Record<Missing, string> = {
  amount: 'Type an amount', less: 'Type a smaller amount', source: 'Choose where the money comes from', drawer: 'Choose the drawer',
  cash: 'Not enough cash in the drawer', bank: 'Choose the bank', transfer: 'Type the transfer number',
};
/** The box or button where it is answered. */
const WHERE: Record<Missing, string> = { amount: 'amount', less: 'amount', source: 'source', drawer: 'drawer', cash: 'amount', bank: 'bank', transfer: 'transfer' };

interface PaySupplierDialogProps {
  /** Null: the invoices that name no supplier. */
  supplierId: number | null;
  /** The invoice it was opened from. Only this one is ticked at first. */
  invoiceId?: number;
  onClose: () => void;
  onPaid: (payment: SupplierPayment) => void;
}

/** One amount for a supplier, shared out over the invoices that are open. */
export function PaySupplierDialog({ supplierId, invoiceId, onClose, onPaid }: PaySupplierDialogProps) {
  const { t } = useTranslation();
  const userId = useAuthStore((s) => s.currentUser?.id);
  const hasShifts = useSettingsStore((s) => s.getSetting('shifts_enabled') !== 'false');
  const banks = useSettingsStore((s) => s.getBankConfig)().filter((account) => account.enabled);
  const form = useRef<HTMLFormElement>(null);

  const [debt, setDebt] = useState<{ name: string | null; invoices: OpenInvoice[]; drawers: Drawer[] } | null>(null);
  /** An amount, or whatever is due or open on the ticked invoices. */
  const [give, setGive] = useState<number | 'due' | 'all'>(0);
  const [off, setOff] = useState<ReadonlySet<number>>(new Set());
  const [from, setFrom] = useState<PaidFrom | null>(null);
  const [shiftId, setShiftId] = useState<number | null>(null);
  const [bank, setBank] = useState(banks.length === 1 ? banks[0].name : '');
  const [transfer, setTransfer] = useState('');
  const [error, setError] = useState('');
  const [isSending, setIsSending] = useState(false);
  /** Counts the answers after which the cursor goes on to the next question. */
  const [answers, setAnswers] = useState(0);

  const load = useCallback(async () => {
    const [supplier, invoices, drawers] = await Promise.all([
      supplierId === null ? null : api.suppliers.getById(supplierId), api.suppliers.getOpenInvoices(supplierId), api.suppliers.getDrawers(),
    ]);
    setDebt({ name: supplier?.name ?? null, invoices, drawers });
    return { invoices, drawers };
  }, [supplierId]);

  const start = useCallback(async () => {
    setError('');
    try {
      const { invoices, drawers } = await load();
      const first = startWith(drawers, userId, hasShifts);
      setFrom(first.from);
      setShiftId(first.shiftId);
      if (invoiceId !== undefined) setOff(new Set(invoices.map(({ id }) => id).filter((id) => id !== invoiceId)));
    } catch (err) {
      setError((err as Error).message);
    }
  }, [load, userId, hasShifts, invoiceId]);
  useEffect(() => { void start(); }, [start]);

  const { name = null, invoices = [], drawers = [] } = debt ?? {};
  const hasDrawer = !hasShifts || drawers.length > 0;
  const ticked = invoices.filter(({ id }) => !off.has(id));
  const open = openOf(ticked);
  const due = dueOf(ticked);
  const amount = give === 'all' ? open : give === 'due' ? due : give;
  const giving: Giving = { amount, from: from === 'drawer' && !hasDrawer ? null : from, drawer: drawers.find(({ shift_id }) => shift_id === shiftId) ?? null, bank, transfer };
  const { drawer } = giving;
  const missing = missingFrom(giving, open, hasShifts);
  const shares = spread(amount, invoices, off);
  const isOnlyThis = ticked.length === 1 && ticked[0].id === invoiceId;

  function goOn() {
    form.current?.querySelector<HTMLElement>(`[data-ask=${missing ? WHERE[missing] : 'pay'}]`)?.focus();
  }
  // What was asked next is there after the next drawing.
  useEffect(goOn, [!debt, answers]); // eslint-disable-line react-hooks/exhaustive-deps

  /** An answer by a button: the cursor goes on. */
  const answer = (change: () => void) => () => { setError(''); change(); setAnswers((n) => n + 1); };

  function tick(id: number) {
    setError('');
    setOff((before) => { const after = new Set(before); if (!after.delete(id)) after.add(id); return after; });
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (isSending) return;
    if (missing) { goOn(); return; }
    setIsSending(true);
    setError('');
    try {
      onPaid(await api.suppliers.pay(askFor(giving, shares)));
    } catch (err) {
      setError((err as Error).message);
      setIsSending(false);
      load().catch(() => undefined); // what is open may have changed; without an answer the old amounts stay
    }
  }

  const aboutSource = missing === 'cash'
    ? t('There should be only {{amount}} in the drawer', { amount: formatAmount(Math.max(0, drawer!.expected_cash)) })
    : giving.from === 'bank' ? t('The bank account of the shop pays. The drawer stays as it is.')
    : giving.from === 'own' ? t('It is not the money of the shop. The drawer stays as it is.')
    : giving.from === 'drawer' && !hasShifts ? t('It is noted that the drawer paid.')
    : giving.from === 'drawer' && drawer ? (amount > 0
      ? t('The shift will expect that much less: {{after}} instead of {{before}}.', { after: formatAmount(drawer.expected_cash - amount), before: formatAmount(drawer.expected_cash) })
      : t('There should be {{amount}} in the drawer.', { amount: formatAmount(drawer.expected_cash) }))
    : !hasDrawer ? t('No shift is open. Open one to take the money out of the drawer.')
    : '';

  return (
    <Dialog open onOpenChange={(isOpen) => { if (!isOpen && !isSending) onClose(); }}>
      <DialogContent className="flex max-h-[94vh] max-w-3xl flex-col gap-3">
        <DialogHeader className="pe-8">
          <DialogTitle className="line-clamp-2">{name ? t('Pay {{name}}', { name: isolated(name) }) : t('Pay invoices without a supplier')}</DialogTitle>
          <DialogDescription className="tabular-nums">{debt ? t('You owe {{amount}}', { amount: isolated(formatCurrency(openOf(invoices))) }) : ' '}</DialogDescription>
        </DialogHeader>

        {!debt ? (error
          ? <div className="space-y-3 py-10 text-center text-sm text-muted-foreground"><p>{error}</p><Button variant="outline" onClick={() => void start()}>{t('Try again')}</Button></div>
          : <Skeleton className="h-80 w-full" />
        ) : invoices.length === 0 ? (
          <div className="space-y-4 py-10 text-center"><p>{t('Everything is paid.')}</p><Button autoFocus className="h-11 px-8" onClick={onClose}>{t('Close')}</Button></div>
        ) : (
          <form ref={form} onSubmit={submit} noValidate className="flex min-h-0 flex-1 flex-col gap-3">
            <div className="flex flex-wrap items-end gap-2">
              <label className="w-44">
                <span className="text-sm font-normal text-muted-foreground">{t('You give')}</span>
                <Input data-ask="amount" type="number" min={0} step={1} autoComplete="off" value={amount || ''} aria-invalid={missing === 'less'}
                  onChange={(e) => { setError(''); setGive(Math.max(0, parseInt(e.target.value, 10) || 0)); }}
                  className="mt-1 !h-12 !text-xl font-bold tabular-nums" />
              </label>
              {([['due', t('What is due'), due], ['all', isOnlyThis ? t('This invoice') : t('Everything'), open]] as const)
                .filter(([what, , sum]) => sum > 0 && (what === 'all' || sum < open))
                .map(([what, label, sum]) => (
                  <Choice key={what} chosen={amount === sum} className="h-12 px-4 text-start leading-tight" onClick={answer(() => setGive(what))}>
                    <span className="block text-xs font-normal text-muted-foreground">{label}</span>
                    <span className="block font-semibold">{formatAmount(sum)}</span>
                  </Choice>
                ))}
              {missing === 'less' && (
                <p role="alert" className="min-w-0 flex-1 basis-40 self-center pt-5 text-sm font-medium text-destructive">
                  {off.size > 0
                    ? t('That is {{amount}} more than on the ticked invoices', { amount: formatAmount(amount - open) })
                    : t('That is {{amount}} more than you owe', { amount: formatAmount(amount - open) })}
                </p>
              )}
            </div>

            <div>
              <div className="text-sm text-muted-foreground">{t('The money comes from')}</div>
              <div role="group" aria-label={t('The money comes from')} className="mt-1 flex gap-2">
                {SOURCES.map(([value, label]) => (
                  <Choice key={value} data-ask={value === (hasDrawer ? 'drawer' : 'bank') ? 'source' : undefined} chosen={giving.from === value} disabled={value === 'drawer' && !hasDrawer}
                    className="min-h-11 flex-1 basis-0" onClick={answer(() => setFrom(value))}>{t(label)}</Choice>
                ))}
              </div>
              {giving.from === 'drawer' && hasShifts && (drawers.length > 1 || drawers[0].user_id !== userId) && (
                <div role="group" aria-label={t('Choose the drawer')} className="mt-2 flex flex-wrap gap-2">
                  {drawers.map(({ shift_id, user_id, username, expected_cash }, i) => (
                    <Choice key={shift_id} data-ask={i === 0 ? 'drawer' : undefined} chosen={shift_id === shiftId} className="px-3" onClick={answer(() => setShiftId(shift_id))}>
                      {user_id === userId ? t('My drawer') : <bdi>{username}</bdi>} <span className="font-normal text-muted-foreground">· {formatAmount(expected_cash)}</span>
                    </Choice>
                  ))}
                </div>
              )}
              {giving.from === 'bank' && (
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  {banks.length > 0
                    ? banks.map((account, i) => <Choice key={account.id || account.name} data-ask={i === 0 ? 'bank' : undefined} chosen={bank === account.name} className="min-h-10 max-w-full truncate px-3" onClick={answer(() => setBank(account.name))}>{account.name}</Choice>)
                    : <Input data-ask="bank" className="!h-10 w-44" value={bank} aria-label={t('Bank Name')} placeholder={t('Bank Name')} onChange={(e) => { setError(''); setBank(e.target.value); }} />}
                  <Input data-ask="transfer" dir="ltr" autoComplete="off" value={transfer} aria-label={t('Transfer number')} placeholder={t('Transfer number')}
                    onChange={(e) => { setError(''); setTransfer(e.target.value); }} className="!h-10 min-w-48 flex-1 font-semibold tabular-nums placeholder:font-normal rtl:text-right" />
                </div>
              )}
              <p role="status" className={cn('mt-1.5 min-h-5 text-sm', missing === 'cash' ? 'font-medium text-destructive' : 'text-muted-foreground')}>{aboutSource}</p>
            </div>

            <div className="min-h-24 flex-1 overflow-y-auto rounded-md border [&>div]:overflow-visible">
              <Table>
                <TableHeader className="sticky top-0 z-10 bg-background">
                  <TableRow>
                    {invoices.length > 1 && (
                      <TableHead className="w-10 text-center">
                        <input type="checkbox" className="h-4 w-4 cursor-pointer align-middle accent-primary" aria-label={t('Select all')} checked={off.size === 0}
                          onChange={() => { setError(''); setOff(new Set(off.size === 0 ? invoices.map(({ id }) => id) : [])); }} />
                      </TableHead>
                    )}
                    <TableHead className="w-10 text-center">#</TableHead>
                    <TableHead>{t('Invoice')}</TableHead>
                    <TableHead>{t('Due')}</TableHead>
                    <TableHead className="text-end">{t('You owe')}</TableHead>
                    <TableHead className="text-end">{t('You give')}</TableHead>
                    <TableHead className="text-end">{t('Left')}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {shares.map(({ invoice, now, left, isOff }, i) => (
                    <TableRow key={invoice.id} className={cn(now > 0 && 'bg-primary/5', invoices.length > 1 && 'cursor-pointer', isOff && 'text-muted-foreground')}
                      onClick={invoices.length > 1 ? () => tick(invoice.id) : undefined}>
                      {invoices.length > 1 && (
                        <TableCell className="text-center">
                          <input type="checkbox" className="h-4 w-4 cursor-pointer align-middle accent-primary" aria-label={displayInvoiceId(invoice)} checked={!isOff}
                            onClick={(e) => e.stopPropagation()} onChange={() => tick(invoice.id)}
                            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); tick(invoice.id); } }} />
                        </TableCell>
                      )}
                      <TableCell className="text-center tabular-nums text-muted-foreground">{i + 1}</TableCell>
                      <TableCell>
                        <span className="block font-medium leading-tight"><bdi>{displayInvoiceId(invoice)}</bdi></span>
                        <span className="block text-xs tabular-nums text-muted-foreground">{dayText(invoice.purchase_date)}</span>
                      </TableCell>
                      <TableCell>{invoice.due[0] && <DueDay day={invoice.due[0].due_date} alertDays={invoice.alert_days_before} />}</TableCell>
                      <TableCell className="text-end tabular-nums">{formatAmount(invoice.open)}</TableCell>
                      <TableCell className="text-end text-base font-bold tabular-nums">{now > 0 ? formatAmount(now) : '–'}</TableCell>
                      <TableCell className="text-end tabular-nums">{left > 0 ? formatAmount(left) : <Badge variant="success">{t('Paid')}</Badge>}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>

            {error && <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm font-medium text-destructive">{error}</p>}
            {!error && invoiceId !== undefined && !invoices.some(({ id }) => id === invoiceId) && <p role="alert" className="text-sm font-medium">{t('This invoice is paid already.')}</p>}

            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" className="h-11 px-5" disabled={isSending} onClick={onClose}>{t('Cancel')}</Button>
              <Button type="submit" data-ask="pay" disabled={isSending} className={cn('h-11 min-w-56 text-base tabular-nums', missing && 'bg-primary/60')}>
                {isSending ? t('Saving...') : missing ? t(WHAT_IS_MISSING[missing]) : t('Pay {{amount}}', { amount: formatAmount(amount) })}
              </Button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CircleCheck } from 'lucide-react';
import { api } from '@/api';
import type { OpenPayment } from '@/api/types';
import { useLiveRefresh } from '@/hooks/useLiveRefresh';
import { formatAmount } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Choice } from '@/components/ui/choice';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { DueDay } from './DueDay';
import { paymentsOf, type When } from './debts';

const REFRESH_SECONDS = 30;

interface DuePaymentsProps {
  changes: number;
  search: string;
  onOpenInvoice: (id: number) => void;
  onPay?: (supplierId: number | null, invoiceId: number) => void;
}

/** Every single payment that is still open: what is late first, then day by day. */
export function DuePayments({ changes, search, onOpenInvoice, onPay }: DuePaymentsProps) {
  const { t } = useTranslation();
  const [payments, setPayments] = useState<OpenPayment[] | null>(null);
  const [error, setError] = useState('');
  const [when, setWhen] = useState<When>('all');

  const load = useCallback(() => {
    api.suppliers.getDuePayments().then((found) => { setPayments(found); setError(''); }, (err: Error) => setError(err.message));
  }, []);
  useEffect(load, [load, changes]);
  useLiveRefresh(load, REFRESH_SECONDS, true);

  const groups = useMemo(() => paymentsOf(payments ?? [], search), [payments, search]);
  const shown = groups[when];
  const names: Record<When, string> = { all: t('All'), late: t('Late'), soon: t('Due soon'), later: t('Later') };

  if (!payments) {
    return error
      ? <div className="space-y-3 py-12 text-center text-sm text-muted-foreground"><p>{error}</p><Button variant="outline" onClick={load}>{t('Try again')}</Button></div>
      : <Skeleton className="h-72 w-full" />;
  }

  return (
    <>
      <div className="flex flex-wrap items-center gap-1.5">
        {(Object.keys(names) as When[]).map((value) => (
          <Choice key={value} className="px-3" chosen={when === value} onClick={() => setWhen(value)}>
            {names[value]} <span className="ms-1 opacity-80">{formatAmount(groups[value].length)}</span>
          </Choice>
        ))}
        <span className="ms-auto text-sm text-muted-foreground">{t('Total')} <b className="ms-1 text-base tabular-nums text-foreground">{formatAmount(shown.reduce((sum, { amount }) => sum + amount, 0))}</b></span>
      </div>
      <div className="min-h-0 flex-1 overflow-auto rounded-md border [&>div]:overflow-visible">
        {shown.length === 0 ? (
          <div className="flex h-full min-h-48 flex-col items-center justify-center gap-3 text-muted-foreground">
            <CircleCheck className="h-10 w-10 opacity-30" />
            <p>{search.trim() ? t('No payments match your search') : t('Nothing has to be paid')}</p>
          </div>
        ) : (
          <Table>
            <TableHeader className="sticky top-0 z-10 bg-background">
              <TableRow>
                <TableHead className="w-10 text-center">#</TableHead>
                <TableHead>{t('Supplier')}</TableHead>
                <TableHead>{t('Invoice')}</TableHead>
                <TableHead>{t('Due Date')}</TableHead>
                <TableHead className="text-end">{t('Amount')}</TableHead>
                <TableHead className="w-28" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.map((payment, i) => (
                <TableRow key={`${payment.purchase_id}-${payment.due}-${i}`}>
                  <TableCell className="text-center tabular-nums text-muted-foreground">{i + 1}</TableCell>
                  <TableCell className="min-w-44 font-medium"><span className="line-clamp-2"><bdi>{payment.supplier ?? t('Without a supplier')}</bdi></span></TableCell>
                  <TableCell>
                    <button type="button" className="rounded-sm text-start hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={() => onOpenInvoice(payment.purchase_id)}>
                      <bdi>{payment.invoice_reference || payment.purchase_number}</bdi>
                    </button>
                  </TableCell>
                  <TableCell><DueDay day={payment.due} alertDays={payment.alert_days_before} /></TableCell>
                  <TableCell className="text-end font-semibold tabular-nums">{formatAmount(payment.amount)}</TableCell>
                  <TableCell className="text-end">
                    {onPay && <Button size="sm" variant="outline" className="h-9 px-4" onClick={() => onPay(payment.supplier_id, payment.purchase_id)}>{t('Pay')}</Button>}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </div>
    </>
  );
}

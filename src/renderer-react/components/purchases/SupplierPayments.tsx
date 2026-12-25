import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Printer, Undo2 } from 'lucide-react';
import { api, localMessage } from '@/api';
import type { PaginatedResult, SupplierPayment } from '@/api/types';
import { PAID_FROM_LABELS } from '@/lib/labels';
import { cn, formatAmount } from '@/lib/utils';
import { dayText, timeText } from '@/lib/when';
import { Button } from '@/components/ui/button';
import { PageTurner } from '@/components/ui/data-pagination';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { printPaymentProof } from './payment-proof';

const PER_PAGE = 20;

interface SupplierPaymentsProps {
  supplierId: number | null;
  /** Another number when something was paid or taken back. */
  changes: number;
  onOpenInvoice: (id: number) => void;
  onUndo?: (id: number) => Promise<void>;
}

/** What was paid to a supplier: when, how much, from where, for which invoices, and by whom. */
export function SupplierPayments({ supplierId, changes, onOpenInvoice, onUndo }: SupplierPaymentsProps) {
  const { t } = useTranslation();
  const [page, setPage] = useState(1);
  const [paid, setPaid] = useState<PaginatedResult<SupplierPayment> | null>(null);
  const [undoing, setUndoing] = useState<number | null>(null);

  const load = useCallback(() => {
    api.suppliers.getPayments(supplierId, page, PER_PAGE).then(setPaid, (err: Error) => toast.error(err.message));
  }, [supplierId, page]);
  useEffect(load, [load, changes]);

  async function undo({ id, undo_blocked }: SupplierPayment) {
    if (undo_blocked) { toast.info(localMessage(undo_blocked)); return; }
    setUndoing(id);
    await onUndo!(id!);
    setUndoing(null);
  }

  if (!paid) return <Skeleton className="h-32 w-full" />;
  if (paid.total === 0) return <p className="rounded-md border py-6 text-center text-sm text-muted-foreground">{t('Nothing was paid yet.')}</p>;
  return (
    <>
      <div className="rounded-md border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-10 text-center">#</TableHead>
              <TableHead>{t('Date')}</TableHead>
              <TableHead className="text-end">{t('Amount')}</TableHead>
              <TableHead className="ps-6">{t('The money came from')}</TableHead>
              <TableHead>{t('For the invoices')}</TableHead>
              <TableHead>{t('Paid by')}</TableHead>
              <TableHead className="w-24" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {paid.data.map((payment, i) => (
              <TableRow key={payment.id ?? `earlier-${payment.paid_at}-${payment.invoices[0]?.id}-${i}`}>
                <TableCell className="text-center tabular-nums text-muted-foreground">{(page - 1) * PER_PAGE + i + 1}</TableCell>
                <TableCell className="whitespace-nowrap tabular-nums leading-tight">
                  {dayText(payment.paid_at)}
                  <span className="block text-xs text-muted-foreground">{timeText(payment.paid_at)}</span>
                </TableCell>
                <TableCell className="text-end font-semibold tabular-nums">{formatAmount(payment.amount)}</TableCell>
                <TableCell className="ps-6 leading-tight">
                  {payment.taken_from ? t(PAID_FROM_LABELS[payment.taken_from]) : payment.payment_method === 'cash' ? t('Cash') : t('Bank')}
                  <span className="block text-xs text-muted-foreground">
                    <bdi>{payment.drawer_of ?? [payment.bank_name, payment.reference_number].filter(Boolean).join(' · ')}</bdi>
                  </span>
                </TableCell>
                <TableCell>
                  <ul className="space-y-0.5">
                    {payment.invoices.map((invoice) => (
                      <li key={invoice.id} className="flex gap-2 whitespace-nowrap">
                        <button type="button" className="rounded-sm hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={() => onOpenInvoice(invoice.id)}><bdi>{invoice.reference ?? invoice.number}</bdi></button>
                        {payment.invoices.length > 1 && <span className="tabular-nums text-muted-foreground">{formatAmount(invoice.amount)}</span>}
                      </li>
                    ))}
                  </ul>
                </TableCell>
                <TableCell><bdi>{payment.username ?? '–'}</bdi></TableCell>
                <TableCell>
                  <div className="flex justify-end gap-1">
                    <Button variant="ghost" size="icon" className="h-9 w-9" aria-label={t('Print')} title={t('Print')} onClick={() => printPaymentProof(payment)}><Printer className="h-4 w-4" /></Button>
                    {onUndo && payment.id !== null && (
                      <Button variant="ghost" size="sm" className={cn('h-9 gap-1.5 px-2', payment.undo_blocked && 'text-muted-foreground opacity-60')} disabled={undoing !== null} onClick={() => void undo(payment)}>
                        <Undo2 className="h-4 w-4" />{t('Undo')}
                      </Button>
                    )}
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <PageTurner className="mt-2" page={page} pages={paid.totalPages} onPageChange={setPage} />
    </>
  );
}

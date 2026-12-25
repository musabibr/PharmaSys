import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { FileText, Pencil } from 'lucide-react';
import { api } from '@/api';
import type { OpenInvoice, SupplierDebt } from '@/api/types';
import { displayInvoiceId, formatAmount } from '@/lib/utils';
import { dayText } from '@/lib/when';
import { Button } from '@/components/ui/button';
import { Choice } from '@/components/ui/choice';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { DebtAges } from './DebtAges';
import { DueDay } from './DueDay';
import { SupplierPayments } from './SupplierPayments';

interface SupplierDialogProps {
  debt: SupplierDebt;
  /** Another number when an invoice was changed somewhere else on the page. */
  changes: number;
  onClose: () => void;
  onOpenInvoice: (id: number) => void;
  onPay?: () => void;
  onUndo?: (paymentId: number) => Promise<void>;
  onInvoices?: () => void;
  onEdit?: () => void;
}

/** A supplier: what is owed to him, on which invoices and since when, and what was paid. */
export function SupplierDialog({ debt, changes, onClose, onOpenInvoice, onPay, onUndo, onInvoices, onEdit }: SupplierDialogProps) {
  const { t } = useTranslation();
  const { supplier } = debt;
  const id = supplier?.id ?? null;
  const [invoices, setInvoices] = useState<OpenInvoice[] | null>(null);
  const [shown, setShown] = useState<'unpaid' | 'paid'>('unpaid');

  useEffect(() => {
    api.suppliers.getOpenInvoices(id).then(setInvoices, (err: Error) => toast.error(err.message));
  }, [id, debt, changes]);

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="flex max-h-[88vh] max-w-4xl flex-col gap-4">
        <DialogHeader className="pe-8">
          <DialogTitle className="line-clamp-2"><bdi>{supplier?.name ?? t('Without a supplier')}</bdi></DialogTitle>
          <DialogDescription>
            {[supplier?.phone, supplier?.address, supplier?.notes].filter(Boolean).map((text, i) => <span key={i}>{i > 0 && ' · '}<bdi>{text}</bdi></span>)}
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap gap-2">
          {onPay && debt.owed > 0 && <Button className="min-w-32" onClick={onPay}>{t('Pay')}</Button>}
          {onInvoices && <Button variant="outline" className="gap-1.5" onClick={onInvoices}><FileText className="h-4 w-4" />{t('All its invoices')}</Button>}
          {onEdit && <Button variant="outline" className="gap-1.5" onClick={onEdit}><Pencil className="h-4 w-4" />{t('Edit')}</Button>}
        </div>
        <DebtAges debt={debt} />
        <div role="group" className="flex gap-1.5">
          <Choice chosen={shown === 'unpaid'} className="px-4" onClick={() => setShown('unpaid')}>{t('Unpaid invoices')}</Choice>
          <Choice chosen={shown === 'paid'} className="px-4" onClick={() => setShown('paid')}>{t('What was paid')}</Choice>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {shown === 'paid' ? <SupplierPayments supplierId={id} changes={changes} onOpenInvoice={onOpenInvoice} onUndo={onUndo} />
          : !invoices ? <Skeleton className="h-32 w-full" /> : invoices.length === 0 ? (
            <p className="rounded-md border py-6 text-center text-sm text-muted-foreground">{t('Everything is paid.')}</p>
          ) : (
            <div className="rounded-md border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-10 text-center">#</TableHead>
                    <TableHead>{t('Invoice Number')}</TableHead>
                    <TableHead>{t('Date')}</TableHead>
                    <TableHead className="text-end">{t('Total')}</TableHead>
                    <TableHead className="text-end">{t('Left to pay')}</TableHead>
                    <TableHead className="ps-6">{t('Due')}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {invoices.map((invoice, i) => (
                    <TableRow key={invoice.id} className="cursor-pointer hover:bg-muted/50" onClick={() => onOpenInvoice(invoice.id)}>
                      <TableCell className="text-center tabular-nums text-muted-foreground">{i + 1}</TableCell>
                      <TableCell>
                        <button type="button" className="rounded-sm font-medium hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          onClick={(e) => { e.stopPropagation(); onOpenInvoice(invoice.id); }}><bdi>{displayInvoiceId(invoice)}</bdi></button>
                      </TableCell>
                      <TableCell className="tabular-nums">{dayText(invoice.purchase_date)}</TableCell>
                      <TableCell className="text-end tabular-nums text-muted-foreground">{formatAmount(invoice.total_amount)}</TableCell>
                      <TableCell className="text-end font-medium tabular-nums">{formatAmount(invoice.open)}</TableCell>
                      <TableCell className="ps-6">
                        {invoice.due.length === 1
                          ? <DueDay day={invoice.due[0].due_date} alertDays={invoice.alert_days_before} />
                          : <ul className="space-y-1">{invoice.due.map((part, n) => (
                              <li key={n} className="flex items-center gap-4"><DueDay day={part.due_date} alertDays={invoice.alert_days_before} /><span className="ms-auto tabular-nums">{formatAmount(part.amount)}</span></li>
                            ))}</ul>}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

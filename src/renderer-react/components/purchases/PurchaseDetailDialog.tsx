import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { FileDown, Loader2, Pencil, Printer, Trash2 } from 'lucide-react';
import { api } from '@/api';
import type { Purchase, PurchaseItem, PurchasePayment } from '@/api/types';
import { usePermission } from '@/hooks/usePermission';
import { PAID_FROM_LABELS } from '@/lib/labels';
import { cn, displayInvoiceId, formatAmount, formatCost, formatExpiryMMYY, isolated, pageOf, parseCost } from '@/lib/utils';
import { dayText } from '@/lib/when';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { PageTurner } from '@/components/ui/data-pagination';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { DueDay } from './DueDay';
import { EditPurchaseDialog } from './EditPurchaseDialog';
import { quantityOf, useInvoiceActions } from './invoice-actions';
import { notesText } from './invoice-list';

const LINES_PER_PAGE = 20;

interface PurchaseDetailDialogProps {
  id: number;
  /** Another number when an invoice was changed somewhere else on the page. */
  changes: number;
  onClose: () => void;
  onChanged: () => void;
  onPay?: (invoice: Purchase) => void;
}

/** An opened invoice: its goods, what was paid and how, and what is still to be paid. */
export function PurchaseDetailDialog({ id, changes, onClose, onChanged, onPay }: PurchaseDetailDialogProps) {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const { print, saveAsFile, remove, canRemove, sayKept } = useInvoiceActions();
  const mayEdit = usePermission('purchases.edit');
  const [purchase, setPurchase] = useState<Purchase | null>(null);
  const [isEditing, setIsEditing] = useState(false);
  const [line, setLine] = useState<{ id: number; quantity: number; cost: number; price: number } | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [page, setPage] = useState(1);

  const load = useCallback(() => {
    api.purchases.getById(id).then(setPurchase, (err: Error) => { toast.error(err.message); onClose(); });
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps -- only for another invoice
  useEffect(load, [load, changes]);

  async function saveLine(item: PurchaseItem) {
    const { quantity, cost, price } = line!;
    const updates: Record<string, number> = {};
    if (quantity !== item.quantity_received) updates.quantity_received = quantity;
    if (cost !== item.cost_per_parent) updates.cost_per_parent = cost;
    if (price !== item.selling_price_parent) updates.selling_price_parent = price;
    if (Object.keys(updates).length === 0) { setLine(null); return; }
    setIsSaving(true);
    try {
      sayKept((await api.purchases.updateItem(item.id, updates)).stock_kept);
      toast.success(t('Item updated'));
      setLine(null);
      onChanged();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setIsSaving(false);
    }
  }

  async function removeLine(item: PurchaseItem) {
    if (!await confirm({ description: t('Delete this item and its stock batch? This cannot be undone.'), destructive: true })) return;
    try {
      sayKept((await api.purchases.deleteItem(item.id)).stock_kept);
      toast.success(t('Item deleted'));
      onChanged();
    } catch (err) {
      toast.error((err as Error).message);
    }
  }

  const left = purchase ? purchase.total_amount - purchase.total_paid : 0;
  const { items = [], payments = [] } = purchase ?? {};
  const lines = pageOf(items, page, LINES_PER_PAGE);

  return (
    <>
      <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
        <DialogContent className="flex max-h-[92vh] max-w-4xl flex-col gap-3">
          <DialogHeader className="pe-8">
            <DialogTitle className="flex flex-wrap items-center gap-x-3 gap-y-1">
              {purchase && <><span>{t('Invoice')} <bdi>{displayInvoiceId(purchase)}</bdi></span>{left <= 0 && <Badge variant="success">{t('Paid')}</Badge>}</>}
            </DialogTitle>
            <DialogDescription>
              {purchase && [purchase.supplier_name ?? t('Without a supplier'), dayText(purchase.purchase_date), purchase.username && t('entered by {{name}}', { name: isolated(purchase.username) })]
                .filter(Boolean).map((text, i) => <span key={i}>{i > 0 && ' · '}<bdi>{text}</bdi></span>)}
            </DialogDescription>
          </DialogHeader>

          {!purchase ? <Skeleton className="h-72 w-full" /> : (
            <>
              <div className="flex flex-wrap items-center gap-2">
                {onPay && left > 0 && <Button className="min-w-32" onClick={() => onPay(purchase)}>{t('Pay')}</Button>}
                {mayEdit && <Button variant="outline" className="gap-1.5" onClick={() => setIsEditing(true)}><Pencil className="h-4 w-4" />{t('Edit')}</Button>}
                <Button variant="outline" className="gap-1.5" onClick={() => void print(id)}><Printer className="h-4 w-4" />{t('Print')}</Button>
                <Button variant="outline" className="gap-1.5" onClick={() => void saveAsFile(id)}><FileDown className="h-4 w-4" />{t('Save as a file')}</Button>
                {canRemove(purchase) && (
                  <Button variant="ghost" className="ms-auto gap-1.5 text-destructive hover:bg-destructive/10 hover:text-destructive"
                    onClick={async () => { if (await remove(purchase)) { onChanged(); onClose(); } }}><Trash2 className="h-4 w-4" />{t('Delete')}</Button>
                )}
              </div>

              <dl className="flex divide-x rounded-md border bg-card rtl:divide-x-reverse">
                {([[t('Total'), purchase.total_amount, ''], [t('Paid'), purchase.total_paid, 'text-success'], [t('Left to pay'), left, 'text-destructive']] as const).map(([label, amount, colour], i) => (
                  <div key={label} className="flex-1 px-3 py-2">
                    <dt className="text-xs text-muted-foreground">{label}{i === 0 && ' SDG'}</dt>
                    <dd className={cn('text-lg font-bold tabular-nums', amount > 0 ? colour : 'text-muted-foreground')}>{amount > 0 ? formatAmount(amount) : '–'}</dd>
                  </div>
                ))}
              </dl>

              <div className="min-h-0 flex-1 space-y-4 overflow-y-auto">
                {items.length > 0 && (
                  <section>
                    <h3 className="mb-1.5 text-sm font-semibold">{t('Items')}</h3>
                    <div className="rounded-md border">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead className="w-10 text-center">#</TableHead>
                            <TableHead>{t('Product')}</TableHead>
                            <TableHead className="text-end">{t('Qty')}</TableHead>
                            <TableHead className="text-end">{t('Cost')}</TableHead>
                            <TableHead className="text-end">{t('Sell Price')}</TableHead>
                            <TableHead className="text-end">{t('Total')}</TableHead>
                            <TableHead>{t('Expiry')}</TableHead>
                            {mayEdit && <TableHead className="w-24" />}
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {lines.rows.map((item, i) => {
                            const typed = line?.id === item.id ? line : null;
                            return (
                              <TableRow key={item.id}>
                                <TableCell className="text-center tabular-nums text-muted-foreground">{lines.first + i + 1}</TableCell>
                                <TableCell><span className="line-clamp-2 font-medium"><bdi>{item.product_name}</bdi></span></TableCell>
                                <TableCell className="whitespace-nowrap text-end tabular-nums">
                                  {typed ? <Input type="number" min={1} className="h-9 w-20 text-end" aria-label={t('Qty')} value={typed.quantity} onChange={(e) => setLine({ ...typed, quantity: Math.max(1, parseInt(e.target.value, 10) || 1) })} /> : quantityOf(item)}
                                </TableCell>
                                <TableCell className="text-end tabular-nums">
                                  {typed ? <Input type="number" min={0} step={0.001} className="h-9 w-28 text-end" aria-label={t('Cost')} value={typed.cost} onChange={(e) => setLine({ ...typed, cost: Math.max(0, parseCost(e.target.value)) })} /> : formatCost(item.cost_per_parent, '')}
                                </TableCell>
                                <TableCell className="text-end tabular-nums">
                                  {typed ? <Input type="number" min={0} className="h-9 w-28 text-end" aria-label={t('Sell Price')} value={typed.price} onChange={(e) => setLine({ ...typed, price: Math.max(0, parseInt(e.target.value, 10) || 0) })} /> : formatAmount(item.selling_price_parent)}
                                </TableCell>
                                <TableCell className="text-end tabular-nums">{formatAmount(typed ? typed.quantity * typed.cost : item.line_total)}</TableCell>
                                <TableCell className="tabular-nums">{formatExpiryMMYY(item.expiry_date) || '–'}</TableCell>
                                {mayEdit && (
                                  <TableCell>
                                    <div className="flex justify-end gap-1">
                                      {typed ? <>
                                        <Button size="sm" className="h-9" disabled={isSaving} onClick={() => void saveLine(item)}>{isSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : t('Save')}</Button>
                                        <Button variant="outline" size="sm" className="h-9" disabled={isSaving} onClick={() => setLine(null)}>{t('Cancel')}</Button>
                                      </> : <>
                                        <Button variant="ghost" size="icon" className="h-9 w-9" aria-label={t('Edit item')} title={t('Edit item')}
                                          onClick={() => setLine({ id: item.id, quantity: item.quantity_received, cost: item.cost_per_parent, price: item.selling_price_parent })}><Pencil className="h-4 w-4" /></Button>
                                        <Button variant="ghost" size="icon" className="h-9 w-9 text-destructive" aria-label={t('Delete item')} title={t('Delete item')} onClick={() => void removeLine(item)}><Trash2 className="h-4 w-4" /></Button>
                                      </>}
                                    </div>
                                  </TableCell>
                                )}
                              </TableRow>
                            );
                          })}
                        </TableBody>
                      </Table>
                    </div>
                    <PageTurner className="mt-2" page={lines.page} pages={lines.pages} onPageChange={setPage} />
                  </section>
                )}

                {payments.length > 0 && (
                  <section>
                    <h3 className="mb-1.5 text-sm font-semibold">{t('Payments')}</h3>
                    <ol className="divide-y rounded-md border">
                      {payments.map((payment, i) => (
                        <li key={payment.id} className="flex items-center gap-4 px-3 py-2 text-sm">
                          <span className="w-6 text-center tabular-nums text-muted-foreground">{i + 1}</span>
                          <Instalment payment={payment} alertDays={purchase.alert_days_before} />
                        </li>
                      ))}
                    </ol>
                  </section>
                )}

                {purchase.notes && (
                  <section>
                    <h3 className="mb-1 text-sm font-semibold">{t('Notes')}</h3>
                    <p className="whitespace-pre-line text-sm"><bdi>{notesText(purchase.notes, t)}</bdi></p>
                  </section>
                )}
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
      {isEditing && purchase && <EditPurchaseDialog purchase={purchase} onOpenChange={setIsEditing} onSaved={onChanged} />}
    </>
  );
}

/** One part of what has to be paid: when it is due, or when and how it was paid. */
function Instalment({ payment, alertDays }: { payment: PurchasePayment; alertDays: number }) {
  const { t } = useTranslation();
  const { amount, paid_amount, taken_from, payment_method, bank_name, reference_number } = payment;
  if (!payment.is_paid) {
    return <><div className="w-40"><DueDay day={payment.due_date} alertDays={alertDays} /></div><b className="w-28 text-end tabular-nums">{formatAmount(amount)}</b></>;
  }
  const how = [taken_from ? t(PAID_FROM_LABELS[taken_from]) : payment_method === 'cash' ? t('Cash') : t('Bank'), bank_name, reference_number].filter(Boolean).join(' · ');
  return (
    <>
      <div className="w-40 leading-tight">
        <span className="block font-medium text-success">{t('Paid')}</span>
        <span className="block text-xs tabular-nums text-muted-foreground">{dayText(payment.paid_date)}</span>
      </div>
      <b className="w-28 text-end tabular-nums">{formatAmount(paid_amount ?? amount)}</b>
      <span className="min-w-0 truncate text-muted-foreground"><bdi>{paid_amount === 0 ? t('Covered by overpayment') : how}</bdi></span>
    </>
  );
}

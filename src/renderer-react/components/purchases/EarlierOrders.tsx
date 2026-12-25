import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronLeft } from 'lucide-react';
import { api } from '@/api';
import { useApiCall } from '@/api/hooks';
import type { PurchaseOrderDetail, PurchaseOrderDisplayStatus } from '@/api/types';
import { formatCost, formatCurrency, unitLabel } from '@/lib/utils';
import { dayText } from '@/lib/when';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { PageTurner } from '@/components/ui/data-pagination';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

const PAGE_SIZE = 10;

const PURCHASE_ORDER_STATUS_LABELS: Record<PurchaseOrderDisplayStatus, string> = {
  draft: 'Draft', sent: 'Sent', partially_received: 'Partly received', received: 'Fully received', closed: 'Closed', cancelled: 'Cancelled',
};

/** Orders from before there was one list for the whole shop, to look something up. */
export function EarlierOrders({ onClose, onOpenInvoice }: { onClose: () => void; onOpenInvoice: (purchaseId: number) => void }) {
  const { t } = useTranslation();
  const [page, setPage] = useState(1);
  const { data: orders, error } = useApiCall(() => api.purchaseOrders.list({ page, limit: PAGE_SIZE }), [page]);
  const [openId, setOpenId] = useState<number | null>(null);
  const [order, setOrder] = useState<PurchaseOrderDetail | null>(null);
  const [failed, setFailed] = useState('');

  useEffect(() => {
    setOrder(null);
    setFailed('');
    if (openId === null) return;
    let isGone = false;
    api.purchaseOrders.getById(openId).then((found) => { if (!isGone) setOrder(found); }, (err: Error) => { if (!isGone) setFailed(err.message); });
    return () => { isGone = true; };
  }, [openId]);

  const problem = error ?? failed;
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-h-[88vh] max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{order ? order.po_number : t('Earlier orders')}</DialogTitle>
          <DialogDescription>
            {order ? <><bdi>{order.supplier_name}</bdi> · <bdi>{dayText(order.order_date)}</bdi> · {t(PURCHASE_ORDER_STATUS_LABELS[order.display_status])}</>
              : t('From before the list of what we need. What was still open is on that list now.')}
          </DialogDescription>
        </DialogHeader>
        {problem && <p role="alert" className="text-sm text-destructive">{problem}</p>}

        {openId === null ? (
          <>
            <Table>
              <TableHeader><TableRow><TableHead>{t('Order')}</TableHead><TableHead>{t('Date')}</TableHead><TableHead>{t('Supplier')}</TableHead><TableHead>{t('Status')}</TableHead></TableRow></TableHeader>
              <TableBody>
                {orders?.data.length === 0 && <TableRow><TableCell colSpan={4} className="py-8 text-center text-muted-foreground">{t('No purchase orders yet')}</TableCell></TableRow>}
                {orders?.data.map((po) => (
                  <TableRow key={po.id}>
                    <TableCell><button type="button" className="font-medium text-primary hover:underline" onClick={() => setOpenId(po.id)}>{po.po_number}</button></TableCell>
                    <TableCell><bdi>{dayText(po.order_date)}</bdi></TableCell>
                    <TableCell><bdi>{po.supplier_name}</bdi></TableCell>
                    <TableCell><Badge variant="outline">{t(PURCHASE_ORDER_STATUS_LABELS[po.display_status])}</Badge></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <PageTurner className="justify-end" page={page} pages={orders?.totalPages ?? 1} onPageChange={setPage} />
          </>
        ) : (
          <div className="space-y-3">
            <Button size="sm" variant="outline" className="gap-1" onClick={() => setOpenId(null)}><ChevronLeft className="h-4 w-4" />{t('Back')}</Button>
            {order && (
              <>
                <Table>
                  <TableHeader><TableRow><TableHead>{t('Product')}</TableHead><TableHead>{t('Ordered')}</TableHead><TableHead>{t('Arrived')}</TableHead><TableHead className="text-end">{t('Expected cost')}</TableHead></TableRow></TableHeader>
                  <TableBody>
                    {order.items.map((item) => (
                      <TableRow key={item.id}>
                        <TableCell className="font-medium"><bdi>{item.product_name}</bdi></TableCell>
                        <TableCell>{item.quantity} {unitLabel(item.parent_unit)}</TableCell>
                        <TableCell>{item.received_quantity ?? 0}</TableCell>
                        <TableCell className="text-end tabular-nums">{item.expected_cost_parent === null ? '—' : formatCost(item.expected_cost_parent)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
                {order.purchases.length > 0 && (
                  <div>
                    <h4 className="mb-1 text-sm font-semibold">{t('Invoices received against this order')}</h4>
                    {order.purchases.map((p) => (
                      <button key={p.id} type="button" className="flex w-full items-center justify-between rounded border px-2 py-1.5 text-start text-sm hover:bg-muted/50" onClick={() => onOpenInvoice(p.id)}>
                        <span><bdi>{p.invoice_reference || p.purchase_number}</bdi> · <bdi className="text-muted-foreground">{dayText(p.purchase_date)}</bdi></span>
                        <bdi className="tabular-nums">{formatCurrency(p.total_amount)}</bdi>
                      </button>
                    ))}
                  </div>
                )}
                {(order.close_reason || order.notes) && <p className="text-sm text-muted-foreground">{[order.close_reason, order.notes].filter(Boolean).join(' · ')}</p>}
              </>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

import { useRef, useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useSettingsStore } from '@/stores/settings.store';
import { cn, formatCurrency } from '@/lib/utils';
import { paymentMethodLabel, receiptHtml, receiptLines, receiptShop, soldAt, soldQuantity } from '@/lib/receipt';
import { Button } from '@/components/ui/button';
import { Separator } from '@/components/ui/separator';
import { ScrollArea } from '@/components/ui/scroll-area';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import { Printer, Receipt } from 'lucide-react';
import type { Transaction, TransactionItem } from '@/api/types';

// ---------------------------------------------------------------------------
// Props
// ---------------------------------------------------------------------------

interface ReceiptModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  transaction: Transaction | null;
}

// ---------------------------------------------------------------------------
// ReceiptModal
// ---------------------------------------------------------------------------

export function ReceiptModal({ open, onOpenChange, transaction }: ReceiptModalProps) {
  const { t } = useTranslation();
  const settings = useSettingsStore((s) => s.settings);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const isRtl = document.documentElement.dir === 'rtl';

  const shop = useMemo(() => receiptShop(settings), [settings]);
  const items = receiptLines(transaction?.items ?? []);

  // ---- Print handler ----
  const handlePrint = useCallback(() => {
    if (!transaction) return;

    const receipt = receiptHtml(transaction, shop, t, isRtl);

    // Create a hidden iframe for printing
    let iframe = iframeRef.current;
    if (iframe) {
      document.body.removeChild(iframe);
    }

    iframe = document.createElement('iframe');
    iframe.style.position = 'fixed';
    iframe.style.left = '-9999px';
    iframe.style.top = '-9999px';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = 'none';
    document.body.appendChild(iframe);
    iframeRef.current = iframe;

    const iframeDoc = iframe.contentWindow?.document;
    if (iframeDoc) {
      iframeDoc.open();
      iframeDoc.write(receipt.source);
      iframeDoc.close();

      // Wait for content to render before printing
      setTimeout(() => {
        // Close the receipt modal after the print dialog is dismissed
        const iframeWin = iframe!.contentWindow;
        if (iframeWin) {
          iframeWin.addEventListener('afterprint', () => {
            onOpenChange(false);
          }, { once: true });
          iframeWin.print();
        }
      }, 250);
    }
  }, [transaction, shop, t, isRtl, onOpenChange]);

  if (!transaction) return null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md max-h-[90vh]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Receipt className="h-5 w-5" />
            {t('Receipt')}
          </DialogTitle>
          <DialogDescription>
            {t('Transaction')} #{transaction.transaction_number}
          </DialogDescription>
        </DialogHeader>

        <ScrollArea className="max-h-[70vh]">
          {/* The monospaced font is left-to-right only (globals.css). */}
          <div className={cn('space-y-4 px-1 text-sm', !isRtl && 'font-mono')}>
            {/* ---- Header ---- */}
            <div className="text-center">
              <p className="text-base font-bold">{shop.name}</p>
              {[shop.address, shop.phone, shop.header].filter(Boolean).map((text, i) => (
                <p key={i} className="whitespace-pre-line text-xs [unicode-bidi:plaintext]">{text}</p>
              ))}
              <p className="mt-1 text-xs text-muted-foreground">
                {soldAt(transaction)}
              </p>
            </div>

            {/* ---- Customer ---- */}
            {(transaction.customer_name || transaction.customer_phone) && (
              <>
                <Separator />
                <div className="space-y-0.5 text-xs">
                  {transaction.customer_name && (
                    <p>
                      <span className="text-muted-foreground">{t('Customer')}:</span>{' '}
                      {transaction.customer_name}
                    </p>
                  )}
                  {transaction.customer_phone && (
                    <p>
                      <span className="text-muted-foreground">{t('Phone')}:</span>{' '}
                      {transaction.customer_phone}
                    </p>
                  )}
                </div>
              </>
            )}

            <Separator />

            {/* ---- Items table ---- */}
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b">
                  <th className="py-1 text-start font-medium">{t('Item')}</th>
                  <th className="py-1 text-center font-medium">{t('Qty')}</th>
                  <th className="py-1 text-end font-medium">{t('Price')}</th>
                  <th className="py-1 text-center font-medium">{t('Disc')}</th>
                  <th className="py-1 text-end font-medium">{t('Net')}</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item: TransactionItem, idx: number) => (
                  <tr key={item.id ?? idx} className="border-b border-dashed last:border-0">
                    <td className="max-w-[180px] truncate-name py-1 text-start">
                      {item.product_name ?? `#${item.product_id}`}
                    </td>
                    <td className="py-1 text-center tabular-nums">
                      {soldQuantity(item)}
                    </td>
                    <td className="py-1 text-end tabular-nums">
                      {item.unit_price.toLocaleString()}
                    </td>
                    <td className="py-1 text-center tabular-nums">
                      {item.discount_percent > 0 ? `${item.discount_percent}%` : '-'}
                    </td>
                    <td className="py-1 text-end tabular-nums">
                      {item.line_total.toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            <Separator />

            {/* ---- Totals ---- */}
            <div className="space-y-1 text-xs">
              <div className="flex justify-between">
                <span className="text-muted-foreground">{t('Subtotal')}</span>
                <span className="tabular-nums">{formatCurrency(transaction.subtotal)}</span>
              </div>
              {transaction.discount_amount > 0 && (
                <div className="flex justify-between">
                  <span className="text-muted-foreground">{t('Discount')}</span>
                  <span className="tabular-nums text-destructive">
                    -{formatCurrency(transaction.discount_amount)}
                  </span>
                </div>
              )}
              <div className="flex justify-between text-sm font-bold">
                <span>{t('Total')}</span>
                <span className="tabular-nums">{formatCurrency(transaction.total_amount)}</span>
              </div>
            </div>

            <Separator />

            {/* ---- Payment details ---- */}
            <div className="space-y-1 text-xs">
              <div className="flex justify-between">
                <span className="text-muted-foreground">{t('Payment')}</span>
                <span>{t(paymentMethodLabel(transaction.payment_method))}</span>
              </div>
              {transaction.bank_name && (
                <div className="flex justify-between">
                  <span className="text-muted-foreground">{t('Bank')}</span>
                  <span>{transaction.bank_name}</span>
                </div>
              )}
              {(() => {
                // cash_tendered is clamped to total_amount (cash retained, for
                // reconciliation) — the raw amount handed over is cash_received.
                // Fall back to cash_tendered for rows written before that split
                // existed, so old receipts still show a change line correctly.
                const received = transaction.cash_received ?? transaction.cash_tendered;
                if (transaction.payment_method !== 'cash' || received <= transaction.total_amount) return null;
                return (
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">{t('Change')}</span>
                    <span className="tabular-nums">{formatCurrency(received - transaction.total_amount)}</span>
                  </div>
                );
              })()}
            </div>

            {/* ---- Notes ---- */}
            {transaction.notes && (
              <>
                <Separator />
                <div className="text-xs">
                  <span className="text-muted-foreground">{t('Notes')}:</span>{' '}
                  {transaction.notes}
                </div>
              </>
            )}

            {/* ---- Footer ---- */}
            <Separator />
            <p className="whitespace-pre-line text-center text-sm font-semibold [unicode-bidi:plaintext]">{shop.footer || t('Thank you!')}</p>
          </div>
        </ScrollArea>

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
          >
            {t('Close')}
          </Button>
          <Button type="button" onClick={handlePrint}>
            <Printer className="me-2 h-4 w-4" />
            {t('Print')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

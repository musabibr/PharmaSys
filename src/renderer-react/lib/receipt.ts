import type { Transaction, TransactionItem } from '@/api/types';
import { html, type Html } from '@/lib/print';
import { formatCurrency, formatQuantity } from '@/lib/utils';

type Translate = (key: string) => string;

/** A sold quantity in the unit it was sold in: "2 Box", "12 Strip", or "1 Box + 3 Strip" for part of a box. */
export function soldQuantity(item: TransactionItem, t: Translate): string {
  const box = item.parent_unit || t('Base Unit');
  const strip = item.child_unit || t('Small Unit');
  // The pack size at the time of the sale, not today's.
  return item.unit_type === 'child'
    ? `${item.quantity_base} ${strip}`
    : formatQuantity(item.quantity_base, box, strip, item.conversion_factor_snapshot ?? 1);
}

/**
 * The lines as the customer bought them. A line filled from several batches is
 * stored as one row per batch; on a receipt those belong together.
 */
export function receiptLines(items: TransactionItem[]): TransactionItem[] {
  const lines = new Map<string, TransactionItem>();
  for (const item of items) {
    const key = [
      item.product_id, item.unit_type, item.unit_price, item.discount_percent, item.conversion_factor_snapshot,
    ].join('|');
    const line = lines.get(key);
    if (line) {
      line.quantity_base += item.quantity_base;
      line.line_total += item.line_total;
    } else {
      lines.set(key, { ...item });
    }
  }
  return [...lines.values()];
}

export function soldAt(transaction: Transaction): string {
  return new Date(transaction.created_at).toLocaleString();
}

export function paymentMethodLabel(method: string | null): string {
  switch (method) {
    case null: return '-';
    case 'cash': return 'Cash';
    case 'bank_transfer': return 'Bank Transfer';
    case 'mixed': return 'Mixed';
    default: return method;
  }
}

/** What Settings puts on every receipt; empty where nothing is set. */
export interface ReceiptShop { name: string; address: string; phone: string; header: string; footer: string }

export function receiptShop(settings: Record<string, string>): ReceiptShop {
  const text = (key: string) => (settings[key] ?? '').trim();
  return {
    name: text('business_name') || 'PharmaSys', address: text('business_address'), phone: text('business_phone'),
    header: text('receipt_header'), footer: text('receipt_footer'),
  };
}

/** The page that goes to the receipt printer. */
export function receiptHtml(transaction: Transaction, shop: ReceiptShop, t: Translate, isRtl: boolean): Html {
  const items = receiptLines(transaction.items ?? []);
  const startAlign = isRtl ? 'right' : 'left';
  const endAlign = isRtl ? 'left' : 'right';
  const dir = isRtl ? 'rtl' : 'ltr';

  const itemRows = items
    .map(
      (item) => html`
      <tr>
        <td style="text-align:${startAlign};padding:2px 4px;">${item.product_name ?? `#${item.product_id}`}</td>
        <td style="text-align:center;padding:2px 4px;">${soldQuantity(item, t)}</td>
        <td style="text-align:${endAlign};padding:2px 4px;">${item.unit_price.toLocaleString()}</td>
        <td style="text-align:center;padding:2px 4px;">${item.discount_percent > 0 ? `${item.discount_percent}%` : '-'}</td>
        <td style="text-align:${endAlign};padding:2px 4px;">${item.line_total.toLocaleString()}</td>
      </tr>`
    );

  const bankLine =
    transaction.payment_method !== 'cash' && transaction.bank_name
      ? html`<p>${t('Bank')}: ${transaction.bank_name}</p>`
      : '';

  const customerLine =
    transaction.customer_name
      ? html`<p>${t('Customer')}: ${transaction.customer_name}${transaction.customer_phone ? ` (${transaction.customer_phone})` : ''}</p>`
      : '';

  const notesLine =
    transaction.notes
      ? html`<p>${t('Notes')}: ${transaction.notes}</p>`
      : '';

  return html`<!DOCTYPE html>
<html dir="${dir}" lang="${isRtl ? 'ar' : 'en'}">
<head>
  <meta charset="utf-8">
  <title>${t('Receipt')} - ${transaction.transaction_number}</title>
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body {
      font-family: ${isRtl ? html`'Noto Kufi Arabic', 'Segoe UI', 'Arial', sans-serif` : html`'Courier New', Courier, monospace`};
      font-size: ${isRtl ? '13px' : '12px'};
      ${isRtl ? 'line-height: 1.7;' : ''}
      width: 80mm;
      padding: 4mm;
      color: #000;
      direction: ${dir};
    }
    h1 { font-size: 16px; text-align: center; margin-bottom: 4px; }
    .center { text-align: center; }
    .lines { white-space: pre-line; unicode-bidi: plaintext; } /* a phone number keeps its + in front */
    .divider { border-top: 1px dashed #000; margin: 6px 0; }
    table { width: 100%; border-collapse: collapse; }
    th { text-align: ${startAlign}; font-size: 11px; border-bottom: 1px solid #000; padding: 2px 4px; }
    td { font-size: 11px; font-weight: 600; }
    .totals td { padding: 2px 4px; }
    .total-row { font-weight: 800; font-size: 14px; }
    .footer { text-align: center; margin-top: 10px; font-size: 13px; }
    p { margin: 2px 0; }
    @media print {
      body { width: auto; padding: 0; }
    }
  </style>
</head>
<body>
  <h1>${shop.name}</h1>
  ${[shop.address, shop.phone, shop.header].filter(Boolean).map((text) => html`<p class="center lines">${text}</p>`)}
  <div class="divider"></div>
  <p class="center">${soldAt(transaction)}</p>
  <p class="center">${t('Receipt')} #${transaction.transaction_number}</p>
  ${customerLine}
  <div class="divider"></div>
  <table>
    <thead>
      <tr>
        <th style="text-align:${startAlign};">${t('Item')}</th>
        <th style="text-align:center;">${t('Qty')}</th>
        <th style="text-align:${endAlign};">${t('Price')}</th>
        <th style="text-align:center;">${t('Disc')}</th>
        <th style="text-align:${endAlign};">${t('Net')}</th>
      </tr>
    </thead>
    <tbody>
      ${itemRows}
    </tbody>
  </table>
  <div class="divider"></div>
  <table class="totals">
    <tr>
      <td>${t('Subtotal')}</td>
      <td style="text-align:${endAlign};">${formatCurrency(transaction.subtotal)}</td>
    </tr>
    ${transaction.discount_amount > 0 ? html`
    <tr>
      <td>${t('Discount')}</td>
      <td style="text-align:${endAlign};">-${formatCurrency(transaction.discount_amount)}</td>
    </tr>` : ''}
    <tr class="total-row">
      <td>${t('Total')}</td>
      <td style="text-align:${endAlign};">${formatCurrency(transaction.total_amount)}</td>
    </tr>
  </table>
  <div class="divider"></div>
  <p>${t('Payment')}: ${t(paymentMethodLabel(transaction.payment_method))}</p>
  ${bankLine}
  ${notesLine}
  <div class="divider"></div>
  <p class="footer lines">${shop.footer || t('Thank you!')}</p>
</body>
</html>`;
}

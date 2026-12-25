import type { Transaction, TransactionItem } from '@/api/types';
import { barcodeSvg } from '@/lib/barcode';
import { inPractice } from '@/lib/practice';
import { html, type Html } from '@/lib/print';
import { formatAmount, formatCurrency, formatQuantity, isolated, unitLabel } from '@/lib/utils';
import { dayText, momentText, nowText } from '@/lib/when';
import { numberDay, receiptCode, shortNumber } from '../../core/common/receipt-code';
import type { PaperWidth } from '../../core/common/receipt-printer';

type Translate = (key: string, values?: Record<string, unknown>) => string;

interface SoldAs {
  quantity_base: number;
  unit_type: TransactionItem['unit_type'];
  conversion_factor_snapshot?: number;
  parent_unit?: string | null;
  child_unit?: string | null;
}

/** A sold quantity in the unit it was sold in: "2 Box", "12 Strip", or "1 Box + 3 Strip" for part of a box. */
export function soldQuantity(item: SoldAs): string {
  const strip = item.child_unit || 'Small Unit';
  // The pack size at the time of the sale, not today's.
  return item.unit_type === 'child'
    ? `${item.quantity_base} ${unitLabel(strip)}`
    : formatQuantity(item.quantity_base, item.parent_unit || 'Base Unit', strip, item.conversion_factor_snapshot ?? 1);
}

/**
 * The lines as the customer bought them. A line filled from several batches is
 * stored as one row per batch; on a receipt those belong together.
 */
export function receiptLines<Item extends SoldAs & Pick<TransactionItem, 'product_id' | 'unit_price' | 'discount_percent' | 'line_total'>>(items: Item[]): Item[] {
  const lines = new Map<string, Item>();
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

/** What Settings puts on every receipt; empty where nothing is set. */
export interface ReceiptShop { name: string; address: string; phone: string; header: string; footer: string }

export function receiptShop(settings: Record<string, string>): ReceiptShop {
  const text = (key: string) => (settings[key] ?? '').trim();
  return {
    name: text('business_name') || 'PharmaSys', address: text('business_address'), phone: text('business_phone'),
    header: text('receipt_header'), footer: text('receipt_footer'),
  };
}

/** What a receipt printer can't reach at the sides. */
const EDGE: Record<PaperWidth, number> = { 80: 4, 58: 5 };

/** Whether the amount is a number of times the price, which isn't so for a part of a box. */
const isWhole = (item: TransactionItem) => item.unit_type === 'child' || item.quantity_base % (item.conversion_factor_snapshot || 1) === 0;

/** What was paid, and how. */
function payments(transaction: Transaction, t: Translate): Array<[string, number]> {
  const { payment_method, total_amount, cash_tendered } = transaction;
  const bank = transaction.bank_name || t('Bank Transfer');
  if (payment_method === 'mixed') return [[t('Cash'), cash_tendered], [bank, total_amount - cash_tendered]];
  const isBank = payment_method === 'bank_transfer';
  const received = isBank ? total_amount + (transaction.cash_exchange?.cash_amount ?? 0) : Math.max(total_amount, transaction.cash_received ?? 0);
  const paid: [string, number] = [isBank ? bank : t('Cash'), received];
  return received > total_amount ? [paid, [t('Change'), received - total_amount]] : [paid];
}

interface Paper { isRtl: boolean; paper: PaperWidth }

/** A page for the receipt printer. On paper it is as high as on the screen, where it is measured. */
const paperPage = (title: string, shop: ReceiptShop, { isRtl, paper }: Paper, body: Html, t: Translate): Html => {
  // Above and below: a receipt that is torn off in the middle says it, too.
  const practice = inPractice() && html`<p class="practice"><span>${t('PRACTICE')}</span> ${t('Not a receipt')}</p>`;
  return html`<!DOCTYPE html>
<html dir="${isRtl ? 'rtl' : 'ltr'}" lang="${isRtl ? 'ar' : 'en'}">
<head>
  <meta charset="utf-8">
  <title>${title}</title>
  <style>
    @page { margin: 0; }
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body {
      width: ${paper}mm; max-width: 100%; padding: 4mm ${EDGE[paper]}mm; color: #000; background: #fff;
      font: 500 12px/${isRtl ? '1.6' : '1.4'} 'Segoe UI', 'Noto Kufi Arabic', Arial, sans-serif; overflow-wrap: anywhere;
    }
    h1 { font-size: 17px; line-height: 1.4; text-align: center; }
    .lines { text-align: center; white-space: pre-line; unicode-bidi: plaintext; } /* a phone number keeps its + in front */
    .row { display: flex; justify-content: space-between; gap: 0 2mm; break-inside: avoid; }
    .amount { white-space: nowrap; }
    .strong { font-size: 14px; font-weight: 700; text-align: center; }
    section { border-top: 1px dashed #000; margin-top: 1.5mm; padding-top: 1.5mm; }
    ol { list-style-position: outside; padding-inline-start: 5mm; }
    li { break-inside: avoid; padding-bottom: 1mm; }
    li .amount, .name { font-weight: 700; }
    .total { font-size: 15px; font-weight: 800; }
    .code { text-align: center; padding-top: 3mm; break-inside: avoid; }
    .practice { border: 1mm solid #000; margin: 1mm 0 2mm; padding: 1.5mm; text-align: center; font-size: 15px; font-weight: 800; line-height: 1.3; }
    .practice span { display: block; font-size: 24px; }
    svg { display: block; margin: 0 auto 1mm; max-width: 100%; }
  </style>
</head>
<body>
  ${practice}
  <h1>${shop.name}</h1>
  ${body}
  ${practice}
</body>
</html>`;
};

export function receiptHtml(transaction: Transaction, shop: ReceiptShop, t: Translate, paper: Paper): Html {
  const { transaction_number: number, transaction_type, parent_number, subtotal, discount_amount, total_amount } = transaction;
  const isReturn = transaction_type === 'return';
  const title = t(isReturn ? 'Goods came back {{number}}' : 'Receipt {{number}}', { number: isolated(shortNumber(number)) });
  const code = receiptCode(isReturn ? parent_number ?? '' : number);
  const row = (name: string, amount: string | Html) => html`<p class="row"><span>${name}</span><span class="amount">${amount}</span></p>`;

  return paperPage(title, shop, paper, html`
  ${[shop.address, shop.phone, shop.header].filter(Boolean).map((text) => html`<p class="lines">${text}</p>`)}
  <section>
    ${transaction.is_voided === 1 && html`<p class="strong">${t('Cancelled')}</p>`}
    <p class="row" style="flex-wrap: wrap"><b>${title}</b><bdi>${momentText(transaction.created_at)}</bdi></p>
    ${isReturn && parent_number && html`<p>${t('Bought with receipt {{number}} of {{day}}', { number: isolated(shortNumber(parent_number)), day: isolated(dayText(numberDay(parent_number))) })}</p>`}
    ${transaction.customer_name && html`<p>${t('Customer')}: <bdi>${transaction.customer_name}</bdi>${transaction.customer_phone && html` <bdi>${transaction.customer_phone}</bdi>`}</p>`}
  </section>
  <section>
    <ol>
      ${receiptLines(transaction.items ?? []).map((item) => html`
      <li>
        <p class="name"><bdi>${item.product_name ?? `#${item.product_id}`}</bdi></p>
        <p class="row"><span>${soldQuantity(item)}${isWhole(item) && ` × ${formatAmount(item.unit_price)}`}${item.discount_percent > 0 && html` <bdi dir="ltr">−${item.discount_percent}%</bdi>`}</span><span class="amount">${formatAmount(item.line_total)}</span></p>
      </li>`)}
    </ol>
  </section>
  <section>
    ${discount_amount > 0 && [row(t('Subtotal'), formatAmount(subtotal)), row(t('Discount'), html`<bdi dir="ltr">−${formatAmount(discount_amount)}</bdi>`)]}
    <p class="row total"><span>${t(isReturn ? 'Given back' : 'Total')}</span><span class="amount">${formatCurrency(total_amount)}</span></p>
    ${payments(transaction, t).map(([name, amount]) => row(name, formatAmount(amount)))}
    ${transaction.notes && html`<p>${t('Notes')}: <bdi>${transaction.notes}</bdi></p>`}
  </section>
  <section>
    <p class="lines">${shop.footer || t('Thank you!')}</p>
    <div class="code">${code && !inPractice() && barcodeSvg(code)}<bdi>${number}</bdi></div>
  </section>
  `, t);
}

/** Shows whether the printer is the right one, and whether its paper is as wide as was chosen. */
export function testPageHtml(printer: string, shop: ReceiptShop, t: Translate, paper: Paper): Html {
  return paperPage(t('Test page'), shop, paper, html`
  <section>
    <p class="row" style="flex-wrap: wrap"><b>${t('Test page')}</b><bdi>${nowText()}</bdi></p>
    <p><bdi>${printer}</bdi></p>
  </section>
  <section class="row"><span>■</span><span>${t('Is there a black square on both sides? Then the paper is right.')}</span><span>■</span></section>
  `, t);
}

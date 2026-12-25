import i18n from '@/i18n';
import type { SupplierPayment } from '@/api/types';
import { html, printHtml, type Html } from '@/lib/print';
import { receiptShop, type ReceiptShop } from '@/lib/receipt';
import { formatAmount } from '@/lib/utils';
import { momentText } from '@/lib/when';
import { useSettingsStore } from '@/stores/settings.store';

/** What a supplier signs when he was paid. */
export function paymentProof(payment: SupplierPayment, shop: ReceiptShop, t: (text: string) => string): Html {
  const { paid_at, amount, supplier_name, payment_method, bank_name, reference_number, invoices, username } = payment;
  return html`
    <div class="header">
      <div><h2>${shop.name}</h2><p>${[shop.address, shop.phone].filter(Boolean).join(' · ')}</p></div>
      <p>${momentText(paid_at)}</p>
    </div>
    <h3>${t('Proof of payment')}</h3>
    <div class="summary">
      ${supplier_name && html`<p>${t('Supplier')}: <b>${supplier_name}</b></p>`}
      <p>${t('Amount')}: <b>${formatAmount(amount)} SDG</b></p>
      <p>${payment_method === 'cash' ? t('Cash') : [t('Bank'), bank_name, reference_number].filter(Boolean).join(' · ')}</p>
    </div>
    <table>
      <thead><tr><th>#</th><th>${t('Invoice')}</th><th>${t('Amount')}</th></tr></thead>
      <tbody>${invoices.map((invoice, i) => html`<tr><td>${i + 1}</td><td>${invoice.reference ?? invoice.number}</td><td class="num">${formatAmount(invoice.amount)}</td></tr>`)}</tbody>
    </table>
    <p>${t('Paid by')}: ${username ?? '–'}</p>
    <p style="margin-top:48px">${t('Received by (name and signature)')}: ______________________________</p>`;
}

export function printPaymentProof(payment: SupplierPayment): void {
  printHtml(paymentProof(payment, receiptShop(useSettingsStore.getState().settings), i18n.t), { portrait: true });
}

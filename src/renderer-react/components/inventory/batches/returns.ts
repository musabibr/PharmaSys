/** Goods that a supplier is asked to take back: which ones, and the message to him. */
import type { ReturnItem, SupplierReturns } from '@/api/types';
import { displayInvoiceId, formatQuantity, isolated } from '@/lib/utils';
import { dayText, monthText } from '@/lib/when';
import { searchText } from '../../../../core/common/product-names';

type Translate = (text: string, values?: Record<string, unknown>) => string;

export const MONTHS = [1, 3, 6];

/** A batch can have come on two invoices. */
export const keyOf = (item: ReturnItem): string => `${item.batch_id}-${item.purchase_id}`;

export const worthOf = (items: ReturnItem[]): number => items.reduce((sum, item) => sum + (item.cost ?? 0), 0);

export const productsIn = (items: ReturnItem[]): number => new Set(items.map((item) => item.product_id)).size;

/** Those whose name, or one of whose goods, has every word that was typed. */
export function findSuppliers(list: SupplierReturns[], typed: string): SupplierReturns[] {
  const words = typed.toLowerCase().split(/\s+/).filter(Boolean);
  const has = (text: string) => words.every((word) => text.toLowerCase().includes(word));
  return list.filter((s) => has(s.supplier_name ?? '') || s.items.some((item) => has(searchText({ name: item.product_name }))));
}

/** "4711, 24/10/2026" */
export function invoiceText(item: ReturnItem): string {
  if (!item.purchase_number || !item.purchase_date) return '';
  return `${isolated(displayInvoiceId({ invoice_reference: item.invoice_reference, purchase_number: item.purchase_number }))} · ${dayText(item.purchase_date)}`;
}

/** What leaves the stock: once for each batch, also if it came on two invoices. */
export function toTakeOut(items: ReturnItem[]): Array<{ batch_id: number; quantity_base: number }> {
  const units = new Map<number, number>();
  for (const item of items) units.set(item.batch_id, (units.get(item.batch_id) ?? 0) + item.quantity_base);
  return [...units].map(([batch_id, quantity_base]) => ({ batch_id, quantity_base }));
}

/** For WhatsApp. The numbers let him answer "2 and 5"; our own number of an invoice would tell him nothing. */
export function returnMessage(supplier: string, items: ReturnItem[], shop: string, t: Translate, language: string): string {
  const lines = items.map((item, i) => {
    const day = dayText(item.purchase_date);
    const invoice = !day ? '' : item.invoice_reference?.trim()
      ? t('your invoice {{number}} of {{day}}', { number: isolated(item.invoice_reference.trim()), day }) : t('bought on {{day}}', { day });
    const parts = [
      formatQuantity(item.quantity_base, item.parent_unit, item.child_unit, item.conversion_factor, language),
      t('expires {{month}}', { month: monthText(item.expiry_date) }), invoice,
    ].filter(Boolean);
    return `${i + 1}. ${isolated(item.product_name)}: ${parts.join(language === 'ar' ? '، ' : ', ')}`;
  });
  return [t('Hello {{name}},', { name: isolated(supplier) }), t('these goods from you expire soon. Can you take them back or exchange them?'), '', ...lines, '', t('Thank you'), shop].join('\n');
}

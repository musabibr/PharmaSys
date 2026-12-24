/** A purchase order as plain text for WhatsApp or SMS. */
import type { PurchaseOrderDetail } from '@/api/types';
import { formatDate, unitLabel } from '@/lib/utils';

// With slashes, as hyphens turn a date around next to Arabic text
const day = (date: string): string => formatDate(date.slice(0, 10)).replace(/-/g, '/');

export function orderMessage(order: PurchaseOrderDetail, t: (text: string) => string): string {
  return [
    `${t('Purchase order')} ${order.po_number}`,
    order.supplier_name && `${t('Supplier')}: ${order.supplier_name}`,
    `${t('Date')}: ${day(order.order_date)}`,
    order.expected_date && `${t('Expected delivery')}: ${day(order.expected_date)}`,
    '',
    ...order.items.map((item, index) => `${index + 1}. ${(item.product_name ?? '').trim()} — ${item.quantity} ${unitLabel(item.parent_unit)}`),
    ...(order.notes ? ['', order.notes] : []),
  ].filter((line): line is string => typeof line === 'string').join('\n');
}

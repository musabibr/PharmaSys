/** The list of what is needed: finding products while typing, and the list as a message and on paper. */
import type { NeededItem, Product } from '@/api/types';
import { html, type Html } from '@/lib/print';
import type { ReceiptShop } from '@/lib/receipt';
import { unitLabel } from '@/lib/utils';
import { dayText } from '@/lib/when';
import { searchProducts } from '../../../core/common/product-search';

/** What a scanner reads, rather than the name of a medicine. */
export const isBarcode = (text: string): boolean => /^\d{6,}$/.test(text.trim());

const ON_THE_LIST = 1e12;

/** Of products that fit equally well, those on the list come first, then those with the least stock. */
export function findProducts(products: Product[], text: string, listed: ReadonlySet<number | null>, limit: number): Product[] {
  if (text.trim().length < 2) return [];
  const weight = (p: Product) => (listed.has(p.id) ? ON_THE_LIST : 0) - (p.total_stock_base ?? 0);
  return searchProducts(products, text, weight).products.slice(0, limit);
}

/** "20 Box", or nothing while it is left open. */
export function wantedText({ quantity, unit, parent_unit, child_unit }: Pick<NeededItem, 'quantity' | 'unit' | 'parent_unit' | 'child_unit'>): string {
  return quantity ? `${quantity} ${unitLabel(unit === 'child' && child_unit ? child_unit : parent_unit)}` : '';
}

/** A line of the list, as it is sent or printed. */
export type ListedItem = Pick<NeededItem, 'name' | 'quantity' | 'unit' | 'parent_unit' | 'child_unit'>;

type Translate = (text: string, values?: Record<string, unknown>) => string;

/** For WhatsApp: the numbers are those on the screen, so that an answer such as "3 and 7" is enough. */
export function listMessage(items: ListedItem[], t: Translate): string {
  return [
    t('Hello, which of these do you have?'), '',
    ...items.map((item, i) => `${i + 1}. ${item.name.trim()}${item.quantity ? `: ${wantedText(item)}` : ''}`),
  ].join('\n');
}

/** The list on paper, without prices. */
export function listPage(items: ListedItem[], shop: ReceiptShop, today: string, t: Translate): Html {
  return html`<div class="header"><div><h2>${shop.name}</h2>${[shop.address, shop.phone].filter(Boolean).join(' · ')}</div>
    <div><h2>${t('What we need')}</h2>${t('Products: {{count}}', { count: items.length })} · <bdi>${dayText(today)}</bdi></div></div>
    <table><thead><tr><th style="width:36px">#</th><th>${t('Product')}</th><th style="width:150px">${t('Quantity')}</th></tr></thead>
    <tbody>${items.map((item, i) => html`<tr><td>${i + 1}</td><td><bdi>${item.name}</bdi></td><td>${wantedText(item)}</td></tr>`)}</tbody></table>`;
}

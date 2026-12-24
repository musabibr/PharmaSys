/** The list of what is needed: finding products while typing, and the list as a message and on paper. */
import type { NeededItem, Product } from '@/api/types';
import { html, type Html } from '@/lib/print';
import type { ReceiptShop } from '@/lib/receipt';
import { formatDate, unitLabel } from '@/lib/utils';
import { otherKeyboard } from '../../../core/common/keyboard';
import { otherNames } from '../../../core/common/product-names';
import { nameKey } from '../../../core/common/purchase-match';

/** What a scanner reads, rather than the name of a medicine. */
export const isBarcode = (text: string): boolean => /^\d{6,}$/.test(text.trim());

function matching(products: Product[], text: string): Product[] {
  const words = nameKey(text).split(' ').filter(Boolean);
  if (words.length === 0) return [];
  return products.filter((p) => {
    const all = [p.name, p.generic_name, p.barcode, ...otherNames(p)].map(nameKey).join('\n');
    return words.every((word) => all.includes(word));
  });
}

/**
 * Products with every typed word, in any order: "500 amox" finds "Amoxicillin
 * 500mg". Those that start like it come first, then those on the list, then
 * those with the least stock. A text typed with the other keyboard counts too.
 */
export function findProducts(products: Product[], text: string, listed: ReadonlySet<number | null>, limit: number): Product[] {
  if (text.trim().length < 2) return [];
  const scanned = isBarcode(text) && products.find((p) => p.barcode?.trim() === text.trim());
  if (scanned) return [scanned];
  const found = [text, ...otherKeyboard(text)].map((reading) => ({ reading, hits: matching(products, reading) })).find(({ hits }) => hits.length > 0);
  if (!found) return [];
  const start = nameKey(found.reading);
  const rank = (p: Product) => (nameKey(p.name).startsWith(start) ? 0 : 1);
  return found.hits
    .sort((a, b) => rank(a) - rank(b) || Number(listed.has(b.id)) - Number(listed.has(a.id))
      || (a.total_stock_base ?? 0) - (b.total_stock_base ?? 0) || a.name.localeCompare(b.name))
    .slice(0, limit);
}

/** "20 Box", or nothing while it is left open. */
export function wantedText({ quantity, unit, parent_unit, child_unit }: Pick<NeededItem, 'quantity' | 'unit' | 'parent_unit' | 'child_unit'>): string {
  return quantity ? `${quantity} ${unitLabel(unit === 'child' && child_unit ? child_unit : parent_unit)}` : '';
}

type Translate = (text: string, values?: Record<string, unknown>) => string;

/** For WhatsApp: the numbers are those on the screen, so that an answer such as "3 and 7" is enough. */
export function listMessage(items: NeededItem[], t: Translate): string {
  return [
    t('Hello, which of these do you have?'), '',
    ...items.map((item, i) => `${i + 1}. ${item.name.trim()}${item.quantity ? `: ${wantedText(item)}` : ''}`),
  ].join('\n');
}

// With slashes, as hyphens turn a date around next to Arabic text
const day = (iso: string) => formatDate(iso).replace(/-/g, '/');

/** The list on paper, without prices. */
export function listPage(items: NeededItem[], shop: ReceiptShop, today: string, t: Translate): Html {
  return html`<div class="header"><div><h2>${shop.name}</h2>${[shop.address, shop.phone].filter(Boolean).join(' · ')}</div>
    <div><h2>${t('What we need')}</h2>${t('Products: {{count}}', { count: items.length })} · <bdi>${day(today)}</bdi></div></div>
    <table><thead><tr><th style="width:36px">#</th><th>${t('Product')}</th><th style="width:150px">${t('Quantity')}</th></tr></thead>
    <tbody>${items.map((item, i) => html`<tr><td>${i + 1}</td><td><bdi>${item.name}</bdi></td><td>${wantedText(item)}</td></tr>`)}</tbody></table>`;
}

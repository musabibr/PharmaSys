import type { TFunction } from 'i18next';
import type { ProductToBuy } from '@/api/types';
import { html, printHtml } from '@/lib/print';
import { formatQuantity, unitLabel } from '@/lib/utils';
import { nowText } from '@/lib/when';
import { enoughOf, reasonText } from './buy';

/** The whole list for the owner, with the reasons. What a supplier gets is printed by SendListDialog. */
export function printToBuy(products: ProductToBuy[], packs: (p: ProductToBuy) => number, title: string, language: string, t: TFunction): void {
  const quantity = (p: ProductToBuy, base: number) => formatQuantity(base, p.parent_unit, p.child_unit, p.conversion_factor);
  printHtml(html`
    <h2>${t('What to buy')}: ${title}</h2>
    <p>${nowText()} · ${t('Products: {{count}}', { count: products.length })}</p>
    <table>
      <thead><tr><th>#</th><th>${t('Product')}</th><th>${t('Why')}</th><th>${t('In stock')}</th><th>${t('Minimum')}</th><th>${t('Enough for')}</th><th>${t('Bought last from')}</th><th>${t('How many to buy')}</th></tr></thead>
      <tbody>${products.map((p, i) => html`<tr>
        <td>${i + 1}</td><td>${p.name}</td><td>${reasonText(p, language, t)}</td>
        <td>${p.stock_base > 0 ? quantity(p, p.stock_base) : t('Sold out')}</td>
        <td>${p.min_stock_level > 0 ? quantity(p, p.min_stock_level * p.conversion_factor) : '–'}</td>
        <td>${enoughOf(p, language)}</td><td>${p.last_bought?.supplier_name ?? '–'}</td>
        <td><b>${packs(p)} ${unitLabel(p.parent_unit)}</b></td>
      </tr>`)}</tbody>
    </table>`);
}

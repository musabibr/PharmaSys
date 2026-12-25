/** The two lists of the batches screen on paper. */
import type { TFunction } from 'i18next';
import type { Batch, Product } from '@/api/types';
import { howFar } from '@/lib/expiry-words';
import { html, printHtml } from '@/lib/print';
import { formatCost, formatCurrency, formatExpiryMMYY, formatQuantity } from '@/lib/utils';
import { nowText } from '@/lib/when';
import { baseUnitPrice, packPrice, stockCost } from '../../../../core/common/batch-prices';
import { isNoExpiry } from '../../../../core/common/expiry';

export interface Worth { cost: number; retail: number }

export function worthOf(batches: Batch[], packSize: number): Worth {
  return batches.reduce((sum, b) => ({
    cost: sum.cost + stockCost(b, packSize), retail: sum.retail + b.quantity_base * baseUnitPrice(b, packSize),
  }), { cost: 0, retail: 0 });
}

const until = (b: Batch, language: string, t: TFunction) =>
  isNoExpiry(b.expiry_date) ? t('No expiry') : `${formatExpiryMMYY(b.expiry_date)} (${howFar(b.expiry_date, language)})`;

export function printStock(product: Product, batches: Batch[], costs: boolean, t: TFunction, language: string): void {
  const cf = product.conversion_factor || 1;
  const worth = worthOf(batches, cf);
  const amount = (base: number) => formatQuantity(base, product.parent_unit, product.child_unit, cf);
  printHtml(html`
    <h2>${t('Stock Report')}</h2>
    <p>${product.name} · ${nowText()}</p>
    <table>
      <thead><tr><th>${t('Batch')}</th><th>${t('Expiry')}</th><th>${t('Quantity')}</th><th>${t('Price')}</th>${costs ? html`<th>${t('Cost')}</th>` : ''}</tr></thead>
      <tbody>${batches.map((b) => html`<tr>
        <td>${b.batch_number || '—'}</td><td>${until(b, language, t)}</td><td>${amount(b.quantity_base)}</td>
        <td class="num">${formatCurrency(packPrice(b))}</td>${costs ? html`<td class="num">${formatCost(b.cost_per_parent)}</td>` : ''}
      </tr>`)}</tbody>
    </table>
    <div class="summary">
      <p><strong>${t('In stock')}:</strong> ${amount(batches.reduce((sum, b) => sum + b.quantity_base, 0))}</p>
      ${costs ? html`<p><strong>${t('Cost Value')}:</strong> ${formatCurrency(worth.cost)} · <strong>${t('Retail Value')}:</strong> ${formatCurrency(worth.retail)}</p>` : ''}
    </div>`);
}

export function printExpiry(title: string, batches: Batch[], costs: boolean, t: TFunction, language: string): void {
  printHtml(html`
    <h2>${title}</h2>
    <p>${nowText()}</p>
    <table>
      <thead><tr><th>${t('Product')}</th><th>${t('Batch')}</th><th>${t('Expiry')}</th><th>${t('Quantity')}</th>${costs ? html`<th>${t('Cost Value')}</th>` : ''}</tr></thead>
      <tbody>${batches.map((b) => html`<tr>
        <td>${b.product_name ?? ''}</td><td>${b.batch_number || '—'}</td><td>${until(b, language, t)}</td>
        <td>${formatQuantity(b.quantity_base, b.parent_unit ?? '', b.child_unit ?? '', b.conversion_factor ?? 1)}</td>
        ${costs ? html`<td class="num">${formatCurrency(stockCost(b, b.conversion_factor ?? 1))}</td>` : ''}
      </tr>`)}</tbody>
    </table>
    ${costs ? html`<div class="summary"><p><strong>${t('Total Cost Value')}:</strong> ${formatCurrency(batches.reduce((sum, b) => sum + stockCost(b, b.conversion_factor ?? 1), 0))}</p></div>` : ''}`);
}

import type { TFunction } from 'i18next';
import type { StockCheckRow } from '@/api/types';
import { html, printHtml } from '@/lib/print';
import { formatAmount } from '@/lib/utils';
import { nowText } from '@/lib/when';
import { verdict } from './words';

/** What doesn't fit, to look for it on the shelves. */
export function printDifferences(rows: StockCheckRow[], costs: boolean, t: TFunction): void {
  printHtml(html`
    <h2>${t('Is the stock right?')}</h2>
    <p>${nowText()}</p>
    <table>
      <thead><tr><th>#</th><th>${t('Product')}</th><th>${t('Difference')}</th>${costs ? html`<th>${t('Cost (SDG)')}</th>` : ''}<th>${t('Notes')}</th></tr></thead>
      <tbody>${rows.map((row, i) => html`<tr>
        <td>${i + 1}</td><td>${row.name}</td><td>${verdict(row, t).text}</td>${costs ? html`<td class="num">${formatAmount(row.worth)}</td>` : ''}<td></td>
      </tr>`)}</tbody>
    </table>`, { portrait: true });
}

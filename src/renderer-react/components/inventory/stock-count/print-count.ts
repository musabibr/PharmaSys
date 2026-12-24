import type { CycleCount, CycleCountItem } from '@/api/types';
import { html, printHtml, type Html } from '@/lib/print';
import { formatCurrency, formatDate } from '@/lib/utils';
import { todayLocalISO } from '../../../../core/common/dates';
import { differenceValue, isCounted, packName, packSize, quantityText, systemQuantity, unitName } from './count';

interface Options {
  open: boolean;
  /** Leave out what the system expects. */
  blind: boolean;
  showValue: boolean;
  t: (text: string, values?: Record<string, unknown>) => string;
}

/** The rows on paper. Products still to be counted get blanks to write on, so it serves as a count sheet too. */
export function countSheet(count: CycleCount, items: CycleCountItem[], { open, blind, showValue, t }: Options): Html {
  const blank = (item: CycleCountItem) => html`______ ${packName(item, t)}${packSize(item) > 1 && html` &nbsp; ______ ${unitName(item, t)}`}`;
  const difference = (item: CycleCountItem) => {
    if (!isCounted(item) || !item.variance) return isCounted(item) ? '0' : '';
    return `${item.variance < 0 ? t('Shortage') : t('Overage')}: ${quantityText(Math.abs(item.variance), item, t)}`;
  };
  const rows = items.map((item, i) => html`<tr>
    <td>${i + 1}</td>
    <td>${item.product_name}</td>
    ${!blind && html`<td>${quantityText(systemQuantity(item, open), item, t)}</td>`}
    <td>${isCounted(item) ? quantityText(item.counted_quantity!, item, t) : blank(item)}</td>
    ${!blind && html`<td>${difference(item)}</td>`}
    ${showValue && html`<td class="num">${isCounted(item) && item.variance ? formatCurrency(differenceValue(item)) : ''}</td>`}
  </tr>`);
  return html`
    <div class="header"><h2>${count.name}</h2><p>${formatDate(todayLocalISO())}</p></div>
    ${count.notes && html`<p>${count.notes}</p>`}
    <table>
      <thead><tr>
        <th>#</th><th>${t('Product')}</th>
        ${!blind && html`<th>${t('System Qty')}</th>`}
        <th>${t('Counted Qty')}</th>
        ${!blind && html`<th>${t('Difference')}</th>`}
        ${showValue && html`<th class="num">${t('Value')}</th>`}
      </tr></thead>
      <tbody>${rows}</tbody>
    </table>`;
}

export function printCount(count: CycleCount, items: CycleCountItem[], options: Options): void {
  printHtml(countSheet(count, items, options));
}

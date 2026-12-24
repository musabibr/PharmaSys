import type { CycleCount, CycleCountItem } from '@/api/types';
import { html, printHtml, type Html } from '@/lib/print';
import { formatCurrency, formatDate } from '@/lib/utils';
import { todayLocalISO } from '../../../../core/common/dates';
import { differenceValue, isCounted, systemQuantity } from './count';
import { packName, packSize, quantityText, unitName } from './quantities';

interface Options {
  open: boolean;
  /** Leave out what the system expects. */
  blind: boolean;
  showValue: boolean;
  t: (text: string, values?: Record<string, unknown>) => string;
}

/** The rows on paper. Products still to be counted get blanks to write on, so it serves as a count sheet too. */
export function countSheet(count: CycleCount, items: CycleCountItem[], { open, blind, showValue, t }: Options): Html {
  const blank = (item: CycleCountItem) => html`______ ${packName(item)}${packSize(item) > 1 && html` &nbsp; ______ ${unitName(item)}`}`;
  const difference = (item: CycleCountItem) => {
    if (!isCounted(item) || !item.variance) return isCounted(item) ? '0' : '';
    return `${item.variance < 0 ? t('Shortage') : t('Overage')}: ${quantityText(Math.abs(item.variance), item)}`;
  };
  // Before anything was counted there are no differences to show.
  const started = items.some(isCounted);
  const nowrap = html`style="white-space: nowrap"`;
  const rows = items.map((item, i) => html`<tr>
    <td>${i + 1}</td>
    <td>${item.product_name}${item.batch_number && ` (${item.batch_number})`}</td>
    ${!blind && html`<td ${nowrap}>${quantityText(systemQuantity(item, open), item)}</td>`}
    <td ${nowrap}>${isCounted(item) ? quantityText(item.counted_quantity!, item) : blank(item)}</td>
    ${!blind && started && html`<td>${difference(item)}</td>`}
    ${showValue && started && html`<td class="num" ${nowrap}>${isCounted(item) && item.variance ? formatCurrency(differenceValue(item)) : ''}</td>`}
  </tr>`);
  return html`
    <div class="header"><h2>${count.name}</h2><p>${formatDate(todayLocalISO())}</p></div>
    ${count.notes && html`<p>${count.notes}</p>`}
    ${items.some((item) => open && !isCounted(item)) && html`<p>${t('Counted on')}: ______________ &nbsp; ${t('Time')}: __________ &nbsp; ${t('Name')}: ____________________</p>`}
    <table>
      <thead><tr>
        <th>#</th><th>${t('Product')}</th>
        ${!blind && html`<th>${t('System Qty')}</th>`}
        <th>${t('Counted Qty')}</th>
        ${!blind && started && html`<th>${t('Difference')}</th>`}
        ${showValue && started && html`<th class="num">${t('Value')}</th>`}
      </tr></thead>
      <tbody>${rows}</tbody>
    </table>`;
}

export function printCount(count: CycleCount, items: CycleCountItem[], options: Options): void {
  printHtml(countSheet(count, items, options));
}

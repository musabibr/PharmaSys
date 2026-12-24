import type { CountRoundDetails, CycleCountItem } from '@/api/types';
import { html, printHtml, type Html } from '@/lib/print';
import { formatCurrency, formatDate } from '@/lib/utils';
import { differenceValue } from './count';
import { quantityText } from './quantities';
import { entriesOf } from './round';

interface Options {
  showValue: boolean;
  t: (text: string, values?: Record<string, unknown>) => string;
}

const day = (at: string | null | undefined) => (at ? formatDate(at.slice(0, 10)).replace(/-/g, '/') : '');

/** One report for a full count: every part and who counted it, every difference, and what was counted twice. */
export function roundReport(round: CountRoundDetails, items: CycleCountItem[], { showValue, t }: Options): Html {
  const { last, replaced } = entriesOf(items);
  const differences = last.filter((item) => item.variance);
  const value = (sign: 1 | -1) => differences.filter((item) => item.variance! * sign > 0).reduce((sum, item) => sum + differenceValue(item), 0);
  const nowrap = html`style="white-space: nowrap"`;
  const difference = (item: CycleCountItem) => `${item.variance! < 0 ? t('Shortage') : t('Overage')}: ${quantityText(Math.abs(item.variance!), item)}`;
  const left = round.to_count + round.missing.filter((p) => !p.is_absent).length;

  const parts = round.parts.map((part, i) => {
    const own = last.filter((item) => item.part_id === part.id).sort((a, b) => a.counted_at!.localeCompare(b.counted_at!));
    const days = own.map((item) => day(item.counted_at));
    return html`<tr>
      <td>${i + 1}</td>
      <td>${[part.title, `${part.first} – ${part.last}`].filter(Boolean).join(' · ')}</td>
      <td class="num">${part.products - part.to_count} / ${part.products}</td>
      <td>${[...new Set(own.map((item) => item.counted_by_username).filter(Boolean))].join(', ')}</td>
      <td ${nowrap}>${days.length > 0 && [...new Set([days[0], days[days.length - 1]])].join(' – ')}</td>
      <td class="num">${own.filter((item) => item.variance).length}</td>
    </tr>`;
  });
  const rows = differences.map((item, i) => html`<tr>
    <td>${i + 1}</td>
    <td>${item.product_name}</td>
    <td ${nowrap}>${quantityText(item.system_quantity ?? 0, item)}</td>
    <td>${quantityText(item.counted_quantity!, item)}${item.first_quantity != null && ` (${t('was {{quantity}}, corrected by {{name}}', { quantity: quantityText(item.first_quantity, item), name: item.corrected_by_username })})`}</td>
    <td>${difference(item)}</td>
    ${showValue && html`<td class="num" ${nowrap}>${formatCurrency(differenceValue(item))}</td>`}
    <td>${item.counted_by_username} ${day(item.counted_at)}</td>
  </tr>`);

  return html`
    <div class="header"><h2>${round.name}</h2><p>${day(round.created_at)}${round.finished_at && ` – ${day(round.finished_at)}`}</p></div>
    <table>
      <thead><tr><th>${t('Counted')}</th><th>${t('Right from the start')}</th><th>${t('Less than in the system')}</th><th>${t('More than in the system')}</th><th>${t('Not counted')}</th></tr></thead>
      <tbody><tr>
        <td>${round.products - left} / ${round.products}</td>
        <td>${round.right}</td>
        <td>${round.less}${showValue && value(-1) > 0 && ` (${formatCurrency(value(-1))})`}</td>
        <td>${round.more}${showValue && value(1) > 0 && ` (${formatCurrency(value(1))})`}</td>
        <td>${left}</td>
      </tr></tbody>
    </table>
    <h3>${t('Differences')}</h3>
    ${rows.length === 0 ? html`<p>${t('Everything that was counted agrees with the system.')}</p>` : html`<table>
      <thead><tr>
        <th>#</th><th>${t('Product')}</th><th>${t('System Qty')}</th><th>${t('Counted Qty')}</th><th>${t('Difference')}</th>
        ${showValue && html`<th class="num">${t('Value')}</th>`}<th>${t('Counted by')}</th>
      </tr></thead>
      <tbody>${rows}</tbody>
    </table>`}
    <h3>${t('Parts')}</h3>
    <table>
      <thead><tr><th>#</th><th>${t('Part')}</th><th class="num">${t('Counted')}</th><th>${t('Counted by')}</th><th>${t('Date')}</th><th class="num">${t('Differences')}</th></tr></thead>
      <tbody>${parts}</tbody>
    </table>
    ${replaced.length > 0 && html`<h3>${t('Counted again later')}</h3>
    <table>
      <thead><tr><th>${t('Product')}</th><th>${t('Counted Qty')}</th><th>${t('Counted by')}</th></tr></thead>
      <tbody>${replaced.map((item) => html`<tr><td>${item.product_name}</td><td>${quantityText(item.counted_quantity!, item)}</td><td>${item.counted_by_username} ${day(item.counted_at)}</td></tr>`)}</tbody>
    </table>`}`;
}

export function printRound(round: CountRoundDetails, items: CycleCountItem[], options: Options): void {
  printHtml(roundReport(round, items, options));
}

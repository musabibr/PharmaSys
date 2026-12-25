/** What the first page lists, in words: what is the matter, why it matters, and the button that leads there. */
import type { ToDo, WrongDrawer } from '@/api/types';
import type { PermissionKey } from '@/lib/permissions';
import { formatAmount, isolated } from '@/lib/utils';
import { dayText, momentText } from '@/lib/when';
import { addDaysISO, todayLocalISO } from '../../../core/common/dates';

export interface Line {
  id: string;
  tone: 'red' | 'amber' | 'grey';
  title: string;
  detail: string;
  button: string;
  to: string;
  state?: Record<string, unknown>;
  /** Nothing can be done about news but to look at it. Then the line goes, and this is remembered. */
  news?: string[];
}

interface Reader {
  t: (key: string, values?: Record<string, unknown>) => string;
  may: (...permissions: PermissionKey[]) => boolean;
  /** The news that this person has seen. */
  seen: ReadonlySet<string>;
}

/** With more of them, one line is enough for the rest or for all. */
const DEBTS = 3;
const DRAWERS = 2;

const sum = (amounts: number[]) => formatAmount(amounts.reduce((total, amount) => total + amount, 0));
const newsOf = (drawer: WrongDrawer) => `drawer-${drawer.shift_id}`;

/** The most important first. */
export function linesOf(todo: ToDo, { t, may, seen }: Reader, today = todayLocalISO()): Line[] {
  const lines: Line[] = [];
  const { expired, debts = [], no_price, parked, running_out, forgotten_shifts = [], doubled_sales, old_copy, full_count, daily_count, forgotten_counts, found } = todo;

  if (expired?.batches) {
    lines.push({
      id: 'expired', tone: 'red', title: t('Expired goods still in stock: {{count}}', { count: expired.batches }),
      detail: expired.worth
        ? t('They have cost {{amount}}. Take them off the shelf, so that nobody gets them.', { amount: formatAmount(expired.worth) })
        : t('Take them off the shelf, so that nobody gets them.'),
      button: may('inventory.batches.damage', 'inventory.batches.adjust') ? t('Take them out') : t('Look'), to: '/inventory', state: { tab: 'expiry' },
    });
  }

  for (const { supplier_id, supplier, amount, due } of debts.slice(0, DEBTS)) {
    lines.push({
      id: `debt-${supplier_id}`, tone: 'red',
      title: supplier === null
        ? t('Invoices without a supplier: {{amount}} to pay', { amount: formatAmount(amount) })
        : t('{{supplier}} is waiting for {{amount}}', { supplier: isolated(supplier), amount: formatAmount(amount) }),
      detail: due < today ? t('Late since {{day}}', { day: dayText(due) }) : due === addDaysISO(today, 1) ? t('Due tomorrow') : t('Due today'),
      button: may('purchases.pay') ? t('Pay') : t('Look'), to: '/purchases', state: { tab: 'suppliers', paySupplierId: supplier_id },
    });
  }
  const others = debts.slice(DEBTS);
  if (others.length > 0) {
    lines.push({
      id: 'debts', tone: 'red', title: t('More suppliers who are waiting: {{count}}', { count: others.length }),
      detail: t('Together: {{amount}}', { amount: sum(others.map((d) => d.amount)) }), button: t('Look'), to: '/purchases', state: { tab: 'suppliers' },
    });
  }

  const drawers = (todo.drawers ?? []).filter((d) => !seen.has(newsOf(d)));
  const missing = drawers.filter((d) => d.variance < 0);
  if (drawers.length > DRAWERS) {
    lines.push({
      id: 'drawers', tone: missing.length > 0 ? 'red' : 'amber', title: t('Drawers that did not match: {{count}}', { count: drawers.length }),
      detail: t('In the last days {{missing}} were missing, and {{extra}} were too much.', {
        missing: sum(missing.map((d) => -d.variance)), extra: sum(drawers.filter((d) => d.variance > 0).map((d) => d.variance)),
      }),
      button: t('Look'), to: '/shifts', news: drawers.map(newsOf),
    });
  } else {
    for (const drawer of drawers) {
      const values = { name: isolated(drawer.username), amount: formatAmount(Math.abs(drawer.variance)) };
      lines.push({
        id: newsOf(drawer), tone: drawer.variance < 0 ? 'red' : 'amber',
        title: drawer.variance < 0 ? t('{{name}}: {{amount}} missing in the drawer', values) : t('{{name}}: {{amount}} too much in the drawer', values),
        detail: t('Closed on {{when}}', { when: momentText(drawer.closed_at) }) + (drawer.notes ? ` · “${isolated(drawer.notes)}”` : ''),
        button: t('Look'), to: '/shifts', state: { shiftId: drawer.shift_id }, news: [newsOf(drawer)],
      });
    }
  }

  if (no_price) {
    lines.push({
      id: 'no-price', tone: 'amber', title: t('Products without a price: {{count}}', { count: no_price }),
      detail: t('They are on the shelf, but nobody can sell them.'), button: t('Enter prices'), to: '/inventory/price-update', state: { noPrice: true },
    });
  }
  if (parked?.lines) {
    lines.push({
      id: 'parked', tone: 'amber', title: t('Lines of invoices that are not in stock yet: {{count}}', { count: parked.lines }),
      detail: t('They were kept for later. Until then these goods can’t be sold.'), button: t('Finish them'), to: '/purchases', state: { tab: 'invoices', show: 'parked' },
    });
  }
  if (running_out?.products) {
    lines.push({
      id: 'running-out', tone: 'amber', title: t('Products that run out this week: {{count}}', { count: running_out.products }),
      detail: running_out.sold_out
        ? t('Sold out already: {{count}}. Nobody has put them on the order list yet.', { count: running_out.sold_out })
        : t('Going by the last 30 days. Nobody has put them on the order list yet.'),
      button: t('What to buy'), to: '/inventory', state: { tab: 'reorder' },
    });
  }
  for (const { shift_id, username, opened_at } of forgotten_shifts) {
    lines.push({
      id: `shift-${shift_id}`, tone: 'amber', title: t('The shift of {{name}} was not closed', { name: isolated(username) }),
      detail: t('Open since {{when}}', { when: momentText(opened_at) }), button: t('Look'), to: '/shifts', state: { shiftId: shift_id },
    });
  }
  if (doubled_sales) {
    lines.push({
      id: 'doubled', tone: 'amber', title: t('Sales that look as if they were saved twice: {{count}}', { count: doubled_sales }),
      detail: t('Cancel one of the two, or say that both are right.'), button: t('Look at them'), to: '/transactions', state: { doubled: true },
    });
  }

  if (old_copy) {
    lines.push({
      id: 'copy', tone: old_copy.last ? 'grey' : 'amber',
      title: old_copy.last ? t('The last copy outside this computer is from {{day}}', { day: dayText(old_copy.last) }) : t('All data of the shop is on one computer'),
      detail: old_copy.last ? t('If it breaks or is stolen, everything after that day is lost.') : t('If it breaks or is stolen, everything is lost.'),
      button: t('Make a copy'), to: '/settings', state: { tab: 'backup' },
    });
  }
  const count = { to: '/inventory', state: { tab: 'cycle-counts' } };
  if (daily_count) {
    lines.push({
      id: 'daily-count', tone: 'grey', title: t('Products to count today: {{count}}', { count: daily_count }),
      detail: t('Those that nobody has counted for the longest time.'), button: t('Count them'), ...count,
    });
  }
  if (full_count) {
    lines.push({
      id: 'full-count', tone: 'grey', title: t('The full stock count is not finished'),
      detail: t('Counted: {{counted}}. Still to count: {{left}}.', { counted: formatAmount(full_count.counted), left: formatAmount(full_count.to_count) }), button: t('Go on'), ...count,
    });
  }
  if (forgotten_counts) {
    lines.push({
      id: 'forgotten-counts', tone: 'grey', title: t('Stock counts that nobody has finished: {{count}}', { count: forgotten_counts }),
      detail: t('Until then the stock stays as it was.'), button: t('Look at them'), ...count,
    });
  }
  if (found?.times && !seen.has(`found-${found.last}`)) {
    lines.push({
      id: 'found', tone: 'grey', title: t('Found at the till, although the records said there is none: {{count}}', { count: found.times }),
      detail: t('Look who has found what. These products should be counted.'),
      button: t('Look'), to: '/settings', state: { tab: 'log', action: 'FOUND_STOCK' }, news: [`found-${found.last}`],
    });
  }
  return lines;
}

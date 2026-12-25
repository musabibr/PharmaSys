/** The parts of the profit page that can be calculated without it. */
import type { ProfitDay, ProfitProduct, ProfitSums } from '@/api/types';

/** From so many days on, the page shows months. */
const MOST_DAYS = 62;

const add = (a: ProfitDay, b: ProfitDay, date: string): ProfitDay => ({
  date, sales: a.sales + b.sales, returned: a.returned + b.returned, cost: a.cost + b.cost, losses: a.losses + b.losses, expenses: a.expenses + b.expenses, left: a.left + b.left,
});

/** One entry for each day, or for each month (YYYY-MM) if there are too many days to look at. */
export function stepsOf(days: ProfitDay[]): { byMonth: boolean; steps: ProfitDay[] } {
  if (days.length <= MOST_DAYS) return { byMonth: false, steps: days };
  const months = new Map<string, ProfitDay>();
  for (const day of days) {
    const month = day.date.slice(0, 7);
    const sum = months.get(month);
    months.set(month, sum ? add(sum, day, month) : { ...day, date: month });
  }
  return { byMonth: true, steps: [...months.values()] };
}

export type StatementLine = { id: 'total' | 'returned' | 'sales' | 'cost' | 'gross' | 'losses' | 'expenses' | 'left'; amount: number; start: number; width: number };

/** What was sold, what goes off, and what is left: each with its place on a bar as wide as all sales, in percent. */
export function statementOf({ sales, returned, cost, losses, expenses, left }: ProfitSums): StatementLine[] {
  const total = sales + returned;
  const percent = (amount: number) => (total > 0 ? Math.min(100, Math.max(0, (amount / total) * 100)) : 0);
  let rest = total;
  const sum = (id: StatementLine['id'], amount: number): StatementLine => ({ id, amount, start: 0, width: percent(amount) });
  const off = (id: StatementLine['id'], amount: number): StatementLine => {
    const end = percent(rest);
    rest -= amount;
    return { id, amount: 0 - amount, start: percent(rest), width: end - percent(rest) };
  };
  return [
    sum('total', total),
    off('returned', returned),
    sum('sales', sales),
    off('cost', cost),
    sum('gross', sales - cost),
    off('losses', losses),
    off('expenses', expenses),
    sum('left', left),
  ];
}

export type ProductOrder = 'profit' | 'sales' | 'lost';

export const earned = (product: ProfitProduct): number => product.sales - product.cost;

export function productsBy(products: ProfitProduct[], order: ProductOrder): ProfitProduct[] {
  const value = (p: ProfitProduct) => (order === 'profit' ? earned(p) : order === 'sales' ? p.sales : p.lost);
  return products.filter((p) => order !== 'lost' || p.lost > 0)
    .sort((a, b) => value(b) - value(a) || a.name.localeCompare(b.name) || a.product_id - b.product_id);
}

/** Days on which something was sold or came back. */
export const daysWithSales = (days: ProfitDay[]): number => days.filter((day) => day.sales !== 0 || day.returned !== 0).length;

/** "12%", or a dash where nothing was sold. */
export const share = (part: number, whole: number): string => (whole > 0 ? `${Math.round((part / whole) * 100)}%` : '–');

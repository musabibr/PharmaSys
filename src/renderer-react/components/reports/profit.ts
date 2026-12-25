/** The parts of the profit page that can be calculated without it. */
import type { Profit, ProfitDay, ProfitProduct } from '@/api/types';

/** From so many days on, the page shows months. */
const MOST_DAYS = 62;

const add = (a: ProfitDay, b: ProfitDay, date: string): ProfitDay => ({
  date, sales: a.sales + b.sales, cost: a.cost + b.cost, losses: a.losses + b.losses, expenses: a.expenses + b.expenses, left: a.left + b.left,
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

export type StatementLine = { id: 'sales' | 'cost' | 'losses' | 'expenses' | 'left'; amount: number; start: number; width: number };

/** What was sold, what goes off, and what is left: each with its place on a bar as wide as the sales, in percent. */
export function statementOf({ sales, cost, losses, expenses, left }: Pick<Profit, 'sales' | 'cost' | 'losses' | 'expenses' | 'left'>): StatementLine[] {
  const percent = (amount: number) => (sales > 0 ? Math.min(100, Math.max(0, (amount / sales) * 100)) : 0);
  let rest = sales;
  const off = (id: StatementLine['id'], amount: number): StatementLine => {
    const end = percent(rest);
    rest -= amount;
    return { id, amount: -amount, start: percent(rest), width: end - percent(rest) };
  };
  return [
    { id: 'sales', amount: sales, start: 0, width: percent(sales) },
    off('cost', cost),
    ...(losses !== 0 ? [off('losses', losses)] : []),
    off('expenses', expenses),
    { id: 'left', amount: left, start: 0, width: percent(left) },
  ];
}

export type ProductOrder = 'profit' | 'sales' | 'lost';

export const earned = (product: ProfitProduct): number => product.sales - product.cost;

export function productsBy(products: ProfitProduct[], order: ProductOrder): ProfitProduct[] {
  const value = (p: ProfitProduct) => (order === 'profit' ? earned(p) : order === 'sales' ? p.sales : p.lost);
  return products.filter((p) => order !== 'lost' || p.lost > 0)
    .sort((a, b) => value(b) - value(a) || a.name.localeCompare(b.name) || a.product_id - b.product_id);
}

/** "12%", or a dash where nothing was sold. */
export const share = (part: number, whole: number): string => (whole > 0 ? `${Math.round((part / whole) * 100)}%` : '–');

import { daysWithSales, productsBy, share, statementOf, stepsOf } from '@/components/reports/profit';

const day = (date: string, sales: number) => ({ date, sales, returned: 0, cost: sales / 2, losses: 0, expenses: 1, left: sales / 2 - 1 });
const product = (product_id: number, sales: number, cost: number, lost = 0) => ({ product_id, name: `P${product_id}`, parent_unit: 'Box', child_unit: 'Strip', conversion_factor: 1, sold_base: 1, sales, cost, lost }) as any;

it('puts each amount that goes off where the one before ended', () => {
  expect(statementOf({ sales: 800, returned: 200, cost: 400, losses: 50, expenses: 150, left: 200 })).toEqual([
    { id: 'total', amount: 1000, start: 0, width: 100 },
    { id: 'returned', amount: -200, start: 80, width: 20 },
    { id: 'sales', amount: 800, start: 0, width: 80 },
    { id: 'cost', amount: -400, start: 40, width: 40 },
    { id: 'gross', amount: 400, start: 0, width: 40 },
    { id: 'losses', amount: -50, start: 35, width: 5 },
    { id: 'expenses', amount: -150, start: 20, width: 15 },
    { id: 'left', amount: 200, start: 0, width: 20 },
  ]);
});

it('draws nothing past the edges when more was spent than sold', () => {
  const lines = statementOf({ sales: 100, returned: 0, cost: 60, losses: 0, expenses: 500, left: -460 });
  const line = (id: string) => lines.find((one) => one.id === id);
  expect(line('returned')).toEqual({ id: 'returned', amount: 0, start: 100, width: 0 });
  expect(line('expenses')).toMatchObject({ start: 0, width: 40 });
  expect(line('left')).toMatchObject({ amount: -460, width: 0 });
  expect(statementOf({ sales: 0, returned: 0, cost: 0, losses: 0, expenses: 5, left: -5 }).every(({ width }) => width === 0)).toBe(true);
});

it('shows months when there are too many days', () => {
  expect(stepsOf([day('2026-12-01', 10)]).byMonth).toBe(false);
  const days = Array.from({ length: 70 }, (_, i) => day(`2026-${i < 30 ? '11' : '12'}-01`, 10));
  expect(stepsOf(days)).toEqual({ byMonth: true, steps: [
    { date: '2026-11', sales: 300, returned: 0, cost: 150, losses: 0, expenses: 30, left: 120 }, { date: '2026-12', sales: 400, returned: 0, cost: 200, losses: 0, expenses: 40, left: 160 },
  ] });
});

it('orders products, and lists only real losses', () => {
  const all = [product(1, 100, 90), product(2, 80, 20), product(3, 500, 600, 100)];
  const ids = (order: 'profit' | 'sales' | 'lost') => productsBy(all, order).map((p) => p.product_id);
  expect([ids('profit'), ids('sales'), ids('lost')]).toEqual([[2, 1, 3], [3, 1, 2], [3]]);
  expect([share(1, 3), share(1, 0)]).toEqual(['33%', '–']);
});

it('counts the days on which the shop sold something', () => {
  const cameBack = { ...day('2026-12-02', 0), returned: 50 };
  expect(daysWithSales([day('2026-12-01', 10), cameBack, day('2026-12-03', 0)])).toBe(2);
});

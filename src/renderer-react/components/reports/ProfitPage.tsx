import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Profit } from '@/api/types';
import { formatAmount, formatQuantity } from '@/lib/utils';
import { dayText } from '@/lib/when';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ProfitChart } from './ProfitChart';
import { daysWithSales, earned, productsBy, share, stepsOf, type ProductOrder } from './profit';
import { FigureRow, GridTable, ReportPage, Statement, barOf, printReport, type Grid, type Translate } from './report-parts';

/** "24/12/2026", or "12/2026" for a month. */
const stepName = (date: string): string => (date.length === 7 ? `${date.slice(5)}/${date.slice(0, 4)}` : dayText(date));

function daysGrid(profit: Profit, t: Translate): Grid {
  const { byMonth, steps } = stepsOf(profit.days!);
  const wasted = profit.losses !== 0;
  const cells = (row: { sales: number; returned: number; cost: number; losses: number; expenses: number; left: number }) =>
    [row.sales + row.returned, row.returned, row.cost, ...(wasted ? [row.losses] : []), row.expenses, row.left].map(formatAmount);
  return {
    heads: [byMonth ? t('Month') : t('Day'), t('Sales'), t('Returns'), t('Cost'), ...(wasted ? [t('Broken, expired')] : []), t('Expenses'), t('Left')],
    rows: [...steps].reverse().map((step) => [stepName(step.date), ...cells(step)]),
    sum: [t('Total'), ...cells(profit)],
  };
}

const productsGrid = (profit: Profit, order: ProductOrder, t: Translate): Grid => ({
  heads: [t('Product'), t('Sold'), t('Sales'), t('Cost'), t('Profit'), t('Margin %')],
  rows: productsBy(profit.products!, order).map((p) => [
    p.name, formatQuantity(p.sold_base, p.parent_unit, p.child_unit, p.conversion_factor),
    formatAmount(p.sales), formatAmount(p.cost), formatAmount(earned(p)), share(earned(p), p.sales),
  ]),
});

const expensesGrid = (profit: Profit, t: Translate): Grid => ({
  heads: [t('Kind'), t('Number'), t('Amount'), t('Share')],
  rows: profit.expense_kinds!.map(({ category, count, amount }) => [category, count, formatAmount(amount), share(amount, profit.expenses)]),
  sum: [t('Total'), profit.expense_kinds!.reduce((sum, { count }) => sum + count, 0), formatAmount(profit.expenses), ''],
  bars: profit.expense_kinds!.map(({ amount }) => barOf(amount, profit.expenses)),
});

function figures(profit: Profit, t: Translate) {
  const { sales, returned, cost, left } = profit;
  const days = daysWithSales(profit.days ?? []);
  const margin = (part: number) => t('{{share}} of the net sales', { share: share(part, sales) });
  return [
    { label: t('Net sales'), amount: sales, note: t('Returns: {{amount}}', { amount: formatAmount(returned) }) },
    { label: t('Gross profit'), amount: sales - cost, note: margin(sales - cost) },
    { label: t('Net profit'), amount: left, note: margin(left), isLeft: true },
    { label: t('Net profit per day'), amount: days ? Math.round(left / days) : 0, note: t('Days with sales: {{count}}', { count: days }) },
  ];
}

function Products({ profit }: { profit: Profit }) {
  const { t } = useTranslation();
  const [order, setOrder] = useState<ProductOrder>('profit');
  const lost = profit.products!.filter((p) => p.lost > 0).length;
  const choices: Array<[ProductOrder, string]> = [['profit', t('Most profit')], ['sales', t('Sold most')], ['lost', t('Sold below cost: {{count}}', { count: lost })]];
  return (
    <>
      <div className="flex flex-wrap gap-2 border-b px-4 py-3" role="group" aria-label={t('Sort by')}>
        {choices.map(([id, name]) => <Button key={id} size="sm" variant={order === id ? 'default' : 'outline'} aria-pressed={order === id} onClick={() => setOrder(id)}>{name}</Button>)}
      </div>
      <GridTable key={order} grid={productsGrid(profit, order, t)} empty={order === 'lost' ? t('Nothing was sold for less than it cost.') : undefined} />
    </>
  );
}

function Parts({ profit }: { profit: Profit }) {
  const { t } = useTranslation();
  const [tab, setTab] = useState('days');
  const { byMonth, steps } = stepsOf(profit.days!);
  return (
    <Tabs value={tab} onValueChange={setTab} data-tour="profit-parts">
      <TabsList>
        <TabsTrigger value="days">{byMonth ? t('Month by month') : t('Day by day')}</TabsTrigger>
        <TabsTrigger value="products">{t('By product')}</TabsTrigger>
        <TabsTrigger value="expenses">{t('Expenses')}</TabsTrigger>
      </TabsList>
      <div className="mt-3 rounded-lg border bg-card">
        <TabsContent value="days" className="mt-0">
          {steps.length > 1 && <div className="border-b px-4 py-4"><ProfitChart steps={steps} name={stepName} /></div>}
          <GridTable key={`${profit.from}${profit.to}`} grid={daysGrid(profit, t)} />
        </TabsContent>
        <TabsContent value="products" className="mt-0"><Products profit={profit} /></TabsContent>
        <TabsContent value="expenses" className="mt-0"><GridTable grid={expensesGrid(profit, t)} empty={t('No expenses in these days')} /></TabsContent>
      </div>
    </Tabs>
  );
}

/** What the shop earned in some days: after the cost of the goods, what was thrown away, and the expenses. */
export function ProfitPage() {
  const { t } = useTranslation();
  const print = (profit: Profit) => printReport(t('Profit & Loss'), profit, [
    [t('Day by day'), daysGrid(profit, t)], [t('Expenses'), expensesGrid(profit, t)], [t('By product'), productsGrid(profit, 'profit', t)],
  ], t);
  return (
    <ReportPage title={t('Profit & Loss')} about={t('What was sold, what it cost, and what is left for you')} onPrint={print}>
      {(profit) => (
        <>
          <FigureRow figures={figures(profit, t)} />
          <Statement profit={profit} />
          {profit.days!.length > 0 && <Parts profit={profit} />}
        </>
      )}
    </ReportPage>
  );
}

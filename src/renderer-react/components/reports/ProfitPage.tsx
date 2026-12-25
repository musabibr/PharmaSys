import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Printer } from 'lucide-react';
import { api } from '@/api';
import type { PaymentMethod, Profit } from '@/api/types';
import { html, printHtml } from '@/lib/print';
import { cn, formatAmount, formatQuantity, pageOf } from '@/lib/utils';
import { dayText } from '@/lib/when';
import { Button } from '@/components/ui/button';
import { DataPagination } from '@/components/ui/data-pagination';
import { DateRangeField, presetRange, type DateRange } from '@/components/ui/date-field';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ProfitChart } from './ProfitChart';
import { earned, productsBy, share, statementOf, stepsOf, type ProductOrder, type StatementLine } from './profit';

type Translate = (key: string, values?: Record<string, unknown>) => string;
/** The first cell is text, the others are numbers. */
interface Grid { heads: string[]; rows: Array<Array<string | number>>; sum?: Array<string | number> }

const ROWS = 15;
const BAR: Record<StatementLine['id'], string> = {
  sales: 'bg-[hsl(var(--chart-1))]', cost: 'bg-muted-foreground/45', losses: 'bg-muted-foreground/45', expenses: 'bg-muted-foreground/45', left: 'bg-[hsl(var(--chart-2))]',
};

const lineName = (id: StatementLine['id'], t: Translate): string => ({
  sales: t('Sales, without what came back'), cost: t('What the goods cost'), losses: t('Broken and expired goods'),
  expenses: t('Expenses'), left: t('What is left for you'),
})[id];

const methodName = (method: PaymentMethod | null, t: Translate): string =>
  (method === 'bank_transfer' ? t('Bank transfer') : method === 'mixed' ? t('Cash and bank together') : t('Cash'));

/** "24/12/2026", or "12/2026" for a month. */
const stepName = (date: string): string => (date.length === 7 ? `${date.slice(5)}/${date.slice(0, 4)}` : dayText(date));

function daysGrid(profit: Profit, t: Translate): Grid {
  const { byMonth, steps } = stepsOf(profit.days!);
  const wasted = profit.losses !== 0;
  const cells = (row: { sales: number; cost: number; losses: number; expenses: number; left: number }) =>
    [row.sales, row.cost, ...(wasted ? [row.losses] : []), row.expenses, row.left].map(formatAmount);
  return {
    heads: [byMonth ? t('Month') : t('Day'), t('Sales'), t('Cost'), ...(wasted ? [t('Broken, expired')] : []), t('Expenses'), t('Left')],
    rows: [...steps].reverse().map((step) => [stepName(step.date), ...cells(step)]),
    sum: [t('Total'), ...cells(profit)],
  };
}

const productsGrid = (profit: Profit, order: ProductOrder, t: Translate): Grid => ({
  heads: [t('Product'), t('Sold'), t('Sales'), t('Cost'), t('Profit'), t('Profit in %')],
  rows: productsBy(profit.products!, order).map((p) => [
    p.name, formatQuantity(p.sold_base, p.parent_unit, p.child_unit, p.conversion_factor),
    formatAmount(p.sales), formatAmount(p.cost), formatAmount(earned(p)), share(earned(p), p.sales),
  ]),
});

const expensesGrid = (profit: Profit, t: Translate): Grid => ({
  heads: [t('Kind'), t('Number'), t('Amount'), t('Share')],
  rows: profit.expense_kinds!.map(({ category, count, amount }) => [category, count, formatAmount(amount), share(amount, profit.expenses)]),
  sum: [t('Total'), profit.expense_kinds!.reduce((sum, { count }) => sum + count, 0), formatAmount(profit.expenses), ''],
});

function moneyGrid(money: NonNullable<Profit['money']>, t: Translate): Grid {
  const rows = [
    [t('Sales'), money.sales], [t('Given back to customers'), money.returns], [t('Expenses'), money.expenses],
    [t('Paid to suppliers'), money.suppliers], [t('Exchanged between cash and bank'), money.exchanges],
  ] as const;
  const sum = (of: 'cash' | 'bank') => rows.reduce((total, [, moved]) => total + moved[of], 0);
  return {
    heads: ['', t('Cash'), t('Bank'), t('Together')],
    rows: rows.map(([name, { cash, bank }]) => [name, formatAmount(cash), formatAmount(bank), formatAmount(cash + bank)]),
    sum: [t('More or less than before'), formatAmount(sum('cash')), formatAmount(sum('bank')), formatAmount(sum('cash') + sum('bank'))],
  };
}

function paymentsGrid(payments: NonNullable<Profit['payments']>, t: Translate): Grid {
  const all = payments.reduce((sum, { amount }) => sum + amount, 0);
  return {
    heads: [t('How customers paid'), t('Receipts'), t('Amount'), t('Share')],
    rows: payments.map(({ payment_method, count, amount }) => [methodName(payment_method, t), count, formatAmount(amount), share(amount, all)]),
  };
}

function gridHtml({ heads, rows, sum }: Grid) {
  const cell = (value: string | number, i: number) => html`<td class="${i > 0 ? 'num' : ''}">${value}</td>`;
  const name = (head: string) => html`<th>${head}</th>`;
  return html`<table><thead><tr>${heads.map(name)}</tr></thead><tbody>${rows.map((row) => html`<tr>${row.map(cell)}</tr>`)}${sum ? html`<tr style="font-weight:bold">${sum.map(cell)}</tr>` : ''}</tbody></table>`;
}

function print(profit: Profit, t: Translate) {
  const parts: Array<[string, Grid]> = [
    ...(profit.days ? [[t('Day by day'), daysGrid(profit, t)]] as Array<[string, Grid]> : []),
    ...(profit.expense_kinds?.length ? [[t('Expenses'), expensesGrid(profit, t)]] as Array<[string, Grid]> : []),
    ...(profit.money ? [[t('Money in and out'), moneyGrid(profit.money, t)]] as Array<[string, Grid]> : []),
    ...(profit.payments?.length ? [['', paymentsGrid(profit.payments, t)]] as Array<[string, Grid]> : []),
    ...(profit.products?.length ? [[t('By product'), productsGrid(profit, 'profit', t)]] as Array<[string, Grid]> : []),
  ];
  printHtml(html`
    <div class="header"><h2>${t('Profit')}</h2><p><bdi>${dayText(profit.from)} – ${dayText(profit.to)}</bdi></p></div>
    ${gridHtml({ heads: ['', t('Amount')], rows: statementOf(profit).slice(0, -1).map(({ id, amount }) => [lineName(id, t), formatAmount(amount)]), sum: [lineName('left', t), formatAmount(profit.left)] })}
    ${parts.map(([title, grid]) => html`${title ? html`<h3>${title}</h3>` : ''}${gridHtml(grid)}`)}`, { portrait: true });
}

function GridTable({ grid, empty }: { grid: Grid; empty?: string }) {
  const [page, setPage] = useState(1);
  const { t } = useTranslation();
  const shown = pageOf(grid.rows, page, ROWS);
  if (grid.rows.length === 0) return <p className="py-10 text-center text-sm text-muted-foreground">{empty ?? t('Nothing in these days')}</p>;
  const last = grid.heads.length - 1;
  return (
    <div>
      <Table>
        <TableHeader>
          <TableRow>{grid.heads.map((head, i) => <TableHead key={i} className={cn(i > 0 && 'text-end')}>{head}</TableHead>)}</TableRow>
        </TableHeader>
        <TableBody>
          {shown.rows.map((row, r) => (
            <TableRow key={`${shown.first + r}`}>
              {row.map((cell, i) => <TableCell key={i} className={cn('py-2', i > 0 && 'text-end tabular-nums', i === 0 && 'font-medium', i === last && 'font-semibold')}><bdi>{cell}</bdi></TableCell>)}
            </TableRow>
          ))}
          {grid.sum && (
            <TableRow className="border-t-2 bg-muted/40 font-bold">
              {grid.sum.map((cell, i) => <TableCell key={i} className={cn('py-2', i > 0 && 'text-end tabular-nums')}><bdi>{cell}</bdi></TableCell>)}
            </TableRow>
          )}
        </TableBody>
      </Table>
      <DataPagination className="px-4 pb-3" page={shown.page} totalPages={shown.pages} total={grid.rows.length} pageSize={ROWS} onPageChange={setPage} />
    </div>
  );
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

/** What the shop earned in some days: after the cost of the goods, what was thrown away, and the expenses. */
export function ProfitPage() {
  const { t } = useTranslation();
  const [range, setRange] = useState<DateRange>(() => presetRange('thisMonth'));
  const [profit, setProfit] = useState<Profit>();
  const [error, setError] = useState('');
  const [tab, setTab] = useState('');
  const [again, setAgain] = useState(0);
  const asked = useRef(0);

  useEffect(() => {
    const { start, end } = range;
    if (!start || !end || start > end) return;
    const number = ++asked.current;
    setProfit((old) => (old?.from === start && old.to === end ? old : undefined)); // never other days under these dates
    setError('');
    api.reports.getProfit(start, end).then((answer) => {
      if (number !== asked.current) return; // the days were changed meanwhile
      setProfit(answer);
    }, (err: Error) => { if (number === asked.current) setError(err.message); });
  }, [range, again]);

  const tabs = profit && [
    ...(profit.days ? [{ id: 'days', name: stepsOf(profit.days).byMonth ? t('Month by month') : t('Day by day') }] : []),
    ...(profit.products ? [{ id: 'products', name: t('By product') }] : []),
    ...(profit.expense_kinds ? [{ id: 'expenses', name: t('Expenses') }] : []),
    ...(profit.money ? [{ id: 'money', name: t('Money in and out') }] : []),
  ];
  const isEmpty = profit && profit.sales === 0 && profit.cost === 0 && profit.losses === 0 && profit.expenses === 0;

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-5">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <h1 className="text-2xl font-bold tracking-tight">{t('Profit')}</h1>
        <Button variant="outline" className="gap-2" disabled={!profit} onClick={() => profit && print(profit, t)}><Printer className="h-4 w-4" />{t('Print')}</Button>
      </header>
      <div data-tour="profit-days"><DateRangeField value={range} onChange={setRange} /></div>

      {error && (
        <p role="alert" className="flex flex-wrap items-center gap-3 rounded-md bg-destructive/10 px-4 py-3 text-sm">
          <span className="flex-1">{error}</span>
          <Button size="sm" variant="outline" onClick={() => setAgain((n) => n + 1)}>{t('Try again')}</Button>
        </p>
      )}

      {!profit ? !error && <Skeleton className="h-96 w-full" /> : (
        <>
          <section data-tour="profit-sum" className="rounded-lg border bg-card px-5 py-4">
            <dl className="space-y-2.5">
              {statementOf(profit).map(({ id, amount, start, width }) => (
                <div key={id} className={cn('flex items-center gap-4', id === 'left' && 'border-t pt-3')}>
                  <dt className={cn('w-60 shrink-0', id === 'left' && 'text-lg font-bold')}>{lineName(id, t)}</dt>
                  <dd className="relative h-3 flex-1" aria-hidden>
                    {width > 0 && <span className={cn('absolute inset-y-0 min-w-[3px] rounded-sm', BAR[id])} style={{ insetInlineStart: `${start}%`, width: `${width}%` }} />}
                  </dd>
                  <dd className={cn('w-40 shrink-0 text-end tabular-nums', id === 'left' ? cn('text-2xl font-bold', amount < 0 ? 'text-destructive' : 'text-success') : 'font-semibold')}>
                    <bdi>{formatAmount(amount)}</bdi>
                  </dd>
                </div>
              ))}
            </dl>
            {profit.before && (
              <p className="mt-3 border-t pt-3 text-sm text-muted-foreground">
                {t('For comparison, {{days}}: sales {{sales}}, left {{left}}', {
                  days: `\u2068${dayText(profit.before.from)}${profit.before.to === profit.before.from ? '' : ` – ${dayText(profit.before.to)}`}\u2069`,
                  sales: formatAmount(profit.before.sales), left: `\u2068${formatAmount(profit.before.left)}\u2069`,
                })}
              </p>
            )}
          </section>

          {!isEmpty && tabs!.length > 0 && (
            <Tabs value={tabs!.some(({ id }) => id === tab) ? tab : tabs![0].id} onValueChange={setTab} data-tour="profit-parts">
              <TabsList>{tabs!.map(({ id, name }) => <TabsTrigger key={id} value={id}>{name}</TabsTrigger>)}</TabsList>
              <div className="mt-3 rounded-lg border bg-card">
                {profit.days && (
                  <TabsContent value="days" className="mt-0">
                    {profit.days.length > 1 && <div className="border-b px-4 py-4"><ProfitChart steps={stepsOf(profit.days).steps} name={stepName} /></div>}
                    <GridTable key={`${profit.from}${profit.to}`} grid={daysGrid(profit, t)} />
                  </TabsContent>
                )}
                {profit.products && <TabsContent value="products" className="mt-0"><Products profit={profit} /></TabsContent>}
                {profit.expense_kinds && <TabsContent value="expenses" className="mt-0"><GridTable grid={expensesGrid(profit, t)} empty={t('No expenses in these days')} /></TabsContent>}
                {profit.money && (
                  <TabsContent value="money" className="mt-0">
                    <GridTable grid={moneyGrid(profit.money, t)} />
                    {profit.payments!.length > 0 && <div className="border-t"><GridTable grid={paymentsGrid(profit.payments!, t)} /></div>}
                  </TabsContent>
                )}
              </div>
            </Tabs>
          )}
        </>
      )}
    </div>
  );
}

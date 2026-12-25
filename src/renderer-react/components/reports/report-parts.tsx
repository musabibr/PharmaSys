/** What the pages "Profit & Loss" and "Cash Flow" have in common. */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Printer } from 'lucide-react';
import { api } from '@/api';
import type { Profit } from '@/api/types';
import { html, printHtml } from '@/lib/print';
import { cn, formatAmount, pageOf } from '@/lib/utils';
import { dayText } from '@/lib/when';
import { Button } from '@/components/ui/button';
import { DataPagination } from '@/components/ui/data-pagination';
import { DateRangeField, presetRange, type DateRange } from '@/components/ui/date-field';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { share, statementOf, type StatementLine } from './profit';

export type Translate = (key: string, values?: Record<string, unknown>) => string;

/** The first cell of a row is text, the others are numbers. */
export interface Grid {
  heads: string[];
  rows: Array<Array<string | number>>;
  sum?: Array<string | number>;
  /** How much of the whole each row is, in percent; drawn as a bar in the last column. */
  bars?: number[];
}

const ROWS = 15;
const ROLE: Record<StatementLine['id'], 'sum' | 'off' | 'left'> = {
  total: 'sum', returned: 'off', sales: 'sum', cost: 'off', gross: 'sum', losses: 'off', expenses: 'off', left: 'left',
};
const BAR = { sum: 'bg-[hsl(var(--chart-1))]', off: 'bg-muted-foreground/45', left: 'bg-[hsl(var(--chart-2))]' };

const lineName = (id: StatementLine['id'], t: Translate): string => ({
  total: t('Total sales'), returned: t('Returns'), sales: t('Net sales'), cost: t('What the goods cost'), gross: t('Gross profit'),
  losses: t('Broken and expired goods'), expenses: t('Expenses'), left: t('Net profit'),
})[id];

export const barOf = (part: number, whole: number): number => (whole > 0 ? Math.min(100, Math.max(0, (part / whole) * 100)) : 0);

// ── On paper ────────────────────────────────────────────────

function gridHtml({ heads, rows, sum }: Grid) {
  const cell = (value: string | number, i: number) => html`<td class="${i > 0 ? 'num' : ''}">${value}</td>`;
  const name = (head: string) => html`<th>${head}</th>`;
  return html`<table><thead><tr><th>#</th>${heads.map(name)}</tr></thead><tbody>${rows.map((row, i) => html`<tr><td>${i + 1}</td>${row.map(cell)}</tr>`)}${sum ? html`<tr style="font-weight:bold"><td></td>${sum.map(cell)}</tr>` : ''}</tbody></table>`;
}

const statementGrid = (profit: Profit, t: Translate): Grid => {
  const lines = statementOf(profit).map(({ id, amount }) => [lineName(id, t), formatAmount(amount), share(Math.abs(amount), profit.sales)]);
  return { heads: ['', t('Amount'), t('% of net sales')], rows: lines.slice(0, -1), sum: lines[lines.length - 1] };
};

/** The statement, then each part under its title. */
export function printReport(title: string, profit: Profit, parts: Array<[title: string, grid: Grid]>, t: Translate): void {
  printHtml(html`
    <div class="header"><h2>${title}</h2><p><bdi>${dayText(profit.from)} – ${dayText(profit.to)}</bdi></p></div>
    ${[[t('Profit'), statementGrid(profit, t)] as const, ...parts].filter(([, grid]) => grid.rows.length > 0).map(([name, grid]) => html`<h3>${name}</h3>${gridHtml(grid)}`)}`, { portrait: true });
}

// ── On the screen ────────────────────────────────────────────

export function GridTable({ grid, empty }: { grid: Grid; empty?: string }) {
  const [page, setPage] = useState(1);
  const { t } = useTranslation();
  const shown = pageOf(grid.rows, page, ROWS);
  if (grid.rows.length === 0) return <p className="py-10 text-center text-sm text-muted-foreground">{empty ?? t('Nothing in these days')}</p>;
  const last = grid.heads.length - 1;
  return (
    <div>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="w-10 text-end">#</TableHead>
            {grid.heads.map((head, i) => <TableHead key={i} className={cn(i > 0 && 'text-end')}>{head}</TableHead>)}
          </TableRow>
        </TableHeader>
        <TableBody>
          {shown.rows.map((row, r) => (
            <TableRow key={`${shown.first + r}`}>
              <TableCell className="py-2 text-end tabular-nums text-muted-foreground">{shown.first + r + 1}</TableCell>
              {row.map((cell, i) => (
                <TableCell key={i} className={cn('py-2', i > 0 && 'text-end tabular-nums', i === 0 && 'font-medium', i === last && 'font-semibold')}>
                  {i === last && grid.bars
                    ? <span className="flex items-center justify-end gap-2"><span aria-hidden className="h-2 w-24 rounded-sm bg-muted"><span className="block h-full rounded-sm bg-[hsl(var(--chart-1))]" style={{ width: `${grid.bars[shown.first + r]}%` }} /></span><bdi className="w-10">{cell}</bdi></span>
                    : <bdi>{cell}</bdi>}
                </TableCell>
              ))}
            </TableRow>
          ))}
          {grid.sum && (
            <TableRow className="border-t-2 bg-muted/40 font-bold">
              <TableCell />
              {grid.sum.map((cell, i) => <TableCell key={i} className={cn('py-2', i > 0 && 'text-end tabular-nums')}><bdi>{cell}</bdi></TableCell>)}
            </TableRow>
          )}
        </TableBody>
      </Table>
      <DataPagination className="px-4 pb-3" page={shown.page} totalPages={shown.pages} total={grid.rows.length} pageSize={ROWS} onPageChange={setPage} />
    </div>
  );
}

export interface Figure { label: string; amount: number; note?: string; isLeft?: boolean }

/** The figures one looks at first. */
export function FigureRow({ figures }: { figures: Figure[] }) {
  return (
    <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {figures.map(({ label, amount, note, isLeft }) => (
        <div key={label} className="rounded-lg border bg-card px-4 py-3">
          <dt className="text-sm text-muted-foreground">{label}</dt>
          <dd className={cn('text-2xl font-bold tabular-nums', isLeft && (amount < 0 ? 'text-destructive' : 'text-success'))}><bdi>{formatAmount(amount)}</bdi></dd>
          {note && <dd className="text-xs text-muted-foreground"><bdi>{note}</bdi></dd>}
        </div>
      ))}
    </dl>
  );
}

/** From all sales down to what is left, each step with its bar and its part of the net sales. */
export function Statement({ profit }: { profit: Profit }) {
  const { t } = useTranslation();
  const { before } = profit;
  return (
    <section data-tour="profit-sum" className="rounded-lg border bg-card px-5 py-4">
      <dl className="space-y-1.5">
        {statementOf(profit).map(({ id, amount, start, width }) => {
          const role = ROLE[id];
          return (
            <div key={id} className={cn('flex items-center gap-4', role === 'sum' && id !== 'total' && 'border-t pt-1.5 font-semibold', role === 'left' && 'border-t-2 pt-2 text-lg font-bold')}>
              <dt className={cn('w-52 shrink-0', role === 'off' && 'text-muted-foreground')}>{lineName(id, t)}</dt>
              <dd className="relative h-3 flex-1" aria-hidden>
                {width > 0 && <span className={cn('absolute inset-y-0 min-w-[3px] rounded-sm', BAR[role])} style={{ insetInlineStart: `${start}%`, width: `${width}%` }} />}
              </dd>
              <dd className={cn('w-36 shrink-0 text-end tabular-nums', role === 'left' && (amount < 0 ? 'text-destructive' : 'text-success'))}><bdi>{formatAmount(amount)}</bdi></dd>
              <dd className="w-14 shrink-0 text-end text-sm font-normal tabular-nums text-muted-foreground"><bdi>{id === 'total' || id === 'returned' ? '' : share(amount, profit.sales)}</bdi></dd>
            </div>
          );
        })}
      </dl>
      {before && (
        <p className="mt-3 border-t pt-3 text-sm text-muted-foreground">
          {t('For comparison, {{days}}: sales {{sales}}, left {{left}}', {
            days: `\u2068${dayText(before.from)}${before.to === before.from ? '' : ` – ${dayText(before.to)}`}\u2069`,
            sales: formatAmount(before.sales), left: `\u2068${formatAmount(before.left)}\u2069`,
          })}
        </p>
      )}
    </section>
  );
}

/** A report about chosen days: the days, the button to print, and what the server says about them. */
export function ReportPage({ title, about, onPrint, children }: { title: string; about: string; onPrint: (profit: Profit) => void; children: (profit: Profit) => ReactNode }) {
  const { t } = useTranslation();
  const [range, setRange] = useState<DateRange>(() => presetRange('thisMonth'));
  const [profit, setProfit] = useState<Profit>();
  const [error, setError] = useState('');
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

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
          <p className="text-sm text-muted-foreground">{about}</p>
        </div>
        <Button variant="outline" className="gap-2" disabled={!profit} onClick={() => profit && onPrint(profit)}><Printer className="h-4 w-4" />{t('Print')}</Button>
      </header>
      <div data-tour="profit-days"><DateRangeField value={range} onChange={setRange} /></div>

      {error && (
        <p role="alert" className="flex flex-wrap items-center gap-3 rounded-md bg-destructive/10 px-4 py-3 text-sm">
          <span className="flex-1">{error}</span>
          <Button size="sm" variant="outline" onClick={() => setAgain((n) => n + 1)}>{t('Try again')}</Button>
        </p>
      )}
      {profit ? children(profit) : !error && <Skeleton className="h-96 w-full" />}
    </div>
  );
}

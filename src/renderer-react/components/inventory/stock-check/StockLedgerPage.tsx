import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router-dom';
import { ChevronDown, Loader2, Printer, Search, X } from 'lucide-react';
import { api } from '@/api';
import type { StockCheckDetails, StockCheckRow } from '@/api/types';
import { useLiveRefresh } from '@/hooks/useLiveRefresh';
import { usePermission } from '@/hooks/usePermission';
import { useStable } from '@/hooks/useStable';
import { cn, formatAmount, formatCurrency, pageOf } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { DataPagination } from '@/components/ui/data-pagination';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { searchProducts } from '../../../../core/common/product-search';
import { STOCK_CHECK_DAYS } from '../../../../core/common/stock-check';
import { Explanation } from './Explanation';
import { printDifferences } from './print-differences';
import { inOrder, shouldBe, signedQuantity, TONE_CLASS, verdict } from './words';

const PAGE_SIZE = 50;
const REFRESH_SECONDS = 120;
const UNITS = 'w-[5.5rem] shrink-0 text-end text-xs tabular-nums';

interface RowProps {
  row: StockCheckRow;
  number: number;
  /** Of the opened product: what moved its stock, or null while it is read. */
  details?: StockCheckDetails | null;
  onToggle: (productId: number) => void;
  onLeave: (path: string, state?: object) => void;
}

const Row = memo(function Row({ row, number, details, onToggle, onLeave }: RowProps) {
  const { t } = useTranslation();
  const isOpen = details !== undefined;
  const { tone, text } = verdict(row, t);
  return (
    <li className={cn(isOpen && 'bg-muted/30')}>
      <button type="button" aria-expanded={isOpen} onClick={() => onToggle(row.product_id)}
        className="flex min-h-11 w-full items-center gap-2.5 px-2 py-1.5 text-start text-sm hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
        <span className="w-9 shrink-0 text-end tabular-nums text-muted-foreground">{number}</span>
        <span className="min-w-0 flex-1 break-words font-medium"><bdi>{row.name}</bdi></span>
        <span className={UNITS}>{signedQuantity(row.came_in, row)}</span>
        <span className={UNITS}>{signedQuantity(row.sold, row)}</span>
        <span className={UNITS}>{signedQuantity(row.came_back, row)}</span>
        <span className={UNITS}>{signedQuantity(row.adjusted, row)}</span>
        <span className={cn(UNITS, 'font-medium')}>{signedQuantity(shouldBe(row), row)}</span>
        <span className={cn(UNITS, 'font-semibold')}>{signedQuantity(row.on_hand, row)}</span>
        <span className={cn('w-32 shrink-0 text-end font-semibold', TONE_CLASS[tone])}>{text}</span>
        {row.worth !== undefined && <span className="w-20 shrink-0 text-end tabular-nums text-muted-foreground">{row.worth > 0 && formatAmount(row.worth)}</span>}
        <ChevronDown className={cn('h-4 w-4 shrink-0 text-muted-foreground', isOpen && 'rotate-180')} />
      </button>
      {isOpen && <div className="ps-8 pe-2">{details ? <Explanation details={details} onLeave={onLeave} /> : <Loader2 className="my-3 ms-6 h-4 w-4 animate-spin text-muted-foreground" />}</div>}
    </li>
  );
});

/** What came in and went of every product, what should be left of it, and whether that is there. */
export function StockLedgerPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const wanted = (useLocation().state as { productId?: number } | null)?.productId ?? null;
  const canViewCosts = usePermission('inventory.view_costs');
  const [rows, setRows] = useState<StockCheckRow[]>();
  const [error, setError] = useState('');
  const [days, setDays] = useState<number>(STOCK_CHECK_DAYS[1]);
  const [showAll, setShowAll] = useState(true);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [openId, setOpenId] = useState<number | null>(wanted);
  const [details, setDetails] = useState<StockCheckDetails | null>(null);
  const searchField = useRef<HTMLInputElement>(null);
  const asked = useRef(0);

  const load = useCallback(async () => {
    const turn = ++asked.current;
    try {
      const [all, opened] = await Promise.all([api.reports.stockCheck(days), openId === null ? null : api.reports.stockCheckOf(openId, days)]);
      if (turn !== asked.current) return;
      setRows(inOrder(all));
      setDetails(opened);
      setError('');
    } catch (err: unknown) {
      if (turn === asked.current) setError(err instanceof Error ? err.message : String(err));
    }
  }, [days, openId]);
  useEffect(() => { load(); }, [load]);
  useLiveRefresh(load, REFRESH_SECONDS, true);

  const differing = useMemo(() => (rows ?? []).filter((r) => r.difference !== 0 || r.unexplained !== 0), [rows]);
  // Coming back from the invoice or sale of a product that is right: its row has to be there.
  const all = showAll || (rows !== undefined && wanted !== null && wanted === openId && !differing.some((r) => r.product_id === wanted));
  const found = useMemo(() => {
    const list = all ? rows ?? [] : differing;
    return search.trim() ? searchProducts(list, search).products : list;
  }, [rows, differing, all, search]);
  const wantedAt = openId === wanted && page === 1 && !search ? found.findIndex((r) => r.product_id === wanted) : -1;
  const { rows: shown, first, page: current, pages } = pageOf(found, wantedAt >= PAGE_SIZE ? Math.floor(wantedAt / PAGE_SIZE) + 1 : page, PAGE_SIZE);
  const missing = differing.reduce((sum, r) => sum + (r.difference < 0 ? r.worth ?? 0 : 0), 0);

  const toggle = useStable((id: number) => { setDetails(null); setOpenId(openId === id ? null : id); });
  const leave = useStable((path: string, state?: object) => {
    navigate('/stock-ledger', { replace: true, state: { productId: openId } }); // where Back leads
    navigate(path, { state });
  });
  function choose(everything: boolean) {
    setShowAll(everything);
    setOpenId(null);
    setPage(1);
  }
  function type(text: string) {
    setSearch(text);
    setPage(1);
  }

  if (!rows) {
    return error
      ? <div className="space-y-3 py-12 text-center text-sm text-muted-foreground"><p>{error}</p><Button variant="outline" onClick={load}>{t('Try again')}</Button></div>
      : <div className="space-y-3"><Skeleton className="h-10 w-full" /><Skeleton className="h-64 w-full" /></div>;
  }

  const views: Array<[boolean, string]> = [[true, t('All products')], [false, t('Only differences ({{n}})', { n: differing.length })]];
  const periods: Record<number, string> = { 30: t('Counts of the last 30 days'), 90: t('Counts of the last 3 months'), 365: t('Counts of the last year') };
  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{t('Stock Ledger')}</h1>
          <p className="text-sm text-muted-foreground">
            {differing.length === 0
              ? t('Every piece is accounted for. Only a stock count shows whether it is really on the shelf.')
              : t('Click a product to see what came in, what went, and what is missing.')}
            {canViewCosts && missing > 0 && <> {t('What is missing cost {{amount}}.', { amount: formatCurrency(missing) })}</>}
          </p>
        </div>
        <Button variant="outline" size="icon" className="shrink-0" disabled={differing.length === 0} title={t('Print the differences')} aria-label={t('Print the differences')}
          onClick={() => printDifferences(differing, canViewCosts, t)}><Printer className="h-4 w-4" /></Button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="flex rounded-md border p-0.5">
          {views.map(([everything, label]) => (
            <button key={label} type="button" aria-pressed={all === everything} onClick={() => choose(everything)}
              className={cn('h-9 rounded px-3 text-sm tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', all === everything ? 'bg-primary text-primary-foreground' : 'hover:bg-muted')}>
              {label}
            </button>
          ))}
        </div>
        <div className="relative min-w-56 flex-1">
          <Search className="pointer-events-none absolute start-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input ref={searchField} autoFocus className="pe-9 ps-8" placeholder={t('Name or barcode')} aria-label={t('Search')} value={search} onChange={(e) => type(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Escape' && search) { e.stopPropagation(); type(''); } }} />
          {search && (
            <button type="button" className="absolute end-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
              aria-label={t('Clear')} onClick={() => { type(''); searchField.current?.focus(); }}><X className="h-4 w-4" /></button>
          )}
        </div>
        <Select value={String(days)} onValueChange={(value) => { setDays(Number(value)); setPage(1); }}>
          <SelectTrigger className="w-60" aria-label={t('Which counts')}><SelectValue /></SelectTrigger>
          <SelectContent>{STOCK_CHECK_DAYS.map((n) => <SelectItem key={n} value={String(n)}>{periods[n]}</SelectItem>)}</SelectContent>
        </Select>
      </div>

      {error && <p className="text-sm font-medium text-destructive" role="alert">{error}</p>}
      <div className="min-h-0 flex-1 overflow-auto">
        <div className="sticky top-0 z-10 flex items-center gap-2.5 border-b bg-background px-2 py-1.5 text-xs font-medium text-muted-foreground">
          <span className="w-9 shrink-0 text-end">#</span>
          <span className="min-w-0 flex-1">{t('Product')}</span>
          {[t('Came in'), t('Sold'), t('Returns'), t('Adjusted'), t('There should be'), t('In stock')].map((head) => <span key={head} className={UNITS}>{head}</span>)}
          <span className="w-32 shrink-0 text-end">{t('Difference')}</span>
          {canViewCosts && <span className="w-20 shrink-0 text-end">{t('Cost (SDG)')}</span>}
          <span className="w-4 shrink-0" />
        </div>
        <ul className="divide-y" onKeyDown={(e) => { if (e.key === 'Escape' && openId !== null) { e.stopPropagation(); setOpenId(null); } }}>
          {shown.map((row, i) => (
            <Row key={row.product_id} row={row} number={first + i + 1} onToggle={toggle} onLeave={leave}
              details={row.product_id !== openId ? undefined : details?.product_id === openId ? details : null} />
          ))}
          {shown.length === 0 && (
            <li className="space-y-3 py-10 text-center text-sm">
              {search.trim() ? <p className="text-muted-foreground">{all ? t('Nothing found. Try part of the name, or scan the pack.') : t('No difference in a product with this name.')}</p>
                : <p className="text-success">{t('Nothing is missing, and nothing is too many.')}</p>}
              {!all && <Button variant="outline" onClick={() => choose(true)}>{t('Look in all products')}</Button>}
            </li>
          )}
        </ul>
      </div>
      <DataPagination page={current} totalPages={pages} total={found.length} pageSize={PAGE_SIZE} onPageChange={setPage} />
    </div>
  );
}

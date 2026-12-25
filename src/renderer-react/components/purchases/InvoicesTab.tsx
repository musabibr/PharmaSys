import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Bookmark, CalendarDays, FileDown, FileText, GitMerge, MoreVertical, PackagePlus, PackageSearch, Pencil, Printer, Search, Trash2, X } from 'lucide-react';
import { api } from '@/api';
import type { PaginatedResult, Purchase } from '@/api/types';
import { useApiCall } from '@/api/hooks';
import { useDebounce } from '@/hooks/useDebounce';
import { useLiveRefresh } from '@/hooks/useLiveRefresh';
import { usePermission } from '@/hooks/usePermission';
import { useStartIn } from '@/hooks/useStartIn';
import { allPages, html, printHtml } from '@/lib/print';
import { cn, displayInvoiceId, formatAmount } from '@/lib/utils';
import { dayText } from '@/lib/when';
import { Button } from '@/components/ui/button';
import { Combobox } from '@/components/ui/combobox';
import { PageTurner } from '@/components/ui/data-pagination';
import { DateRangeField } from '@/components/ui/date-field';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { AddItemsDialog } from './AddItemsDialog';
import { DueDay } from './DueDay';
import { EditPurchaseDialog } from './EditPurchaseDialog';
import { MergeInvoiceDialog } from './MergeInvoiceDialog';
import { useInvoiceActions } from './invoice-actions';
import { ALL_INVOICES, askedFor, type InvoiceFilters, type Show } from './invoice-list';
import { todayLocalISO } from '../../../core/common/dates';

const PAGE_SIZE = 50;
const REFRESH_SECONDS = 30;
const EVERY = 'all';

const leftOn = (p: Purchase) => Math.max(0, p.total_amount - p.total_paid);

interface InvoicesTabProps {
  filters: InvoiceFilters;
  onFilters: (filters: InvoiceFilters) => void;
  /** Another number when an invoice was changed somewhere else on the page. */
  changes: number;
  onOpen: (invoice: Purchase) => void;
  onPay?: (invoice: Purchase) => void;
  onNew?: () => void;
  onByProduct?: () => void;
  onParked?: () => void;
}

/** Every invoice of every supplier: what is unpaid, what is late, what was paid. */
export function InvoicesTab({ filters, onFilters, changes, onOpen, onPay, onNew, onByProduct, onParked }: InvoicesTabProps) {
  const { t } = useTranslation();
  const mayEdit = usePermission('purchases.edit');
  const mayManage = usePermission('purchases.manage');
  const actions = useInvoiceActions();
  const searchField = useRef<HTMLInputElement>(null);
  const { data: suppliers } = useApiCall(() => api.suppliers.getAll(true), []);
  const [page, setPage] = useState(1);
  const [found, setFound] = useState<(PaginatedResult<Purchase> & { search: string }) | null>(null);
  const [error, setError] = useState('');
  const [parked, setParked] = useState(0);
  const [editing, setEditing] = useState<Purchase | null>(null);
  const [merging, setMerging] = useState<Purchase | null>(null);
  const [adding, setAdding] = useState<Purchase | null>(null);

  const { show, supplierId, days } = filters;
  const search = useDebounce(filters.search.trim(), 300);
  const asked = JSON.stringify(askedFor({ search, show, supplierId, days }));
  const isFiltered = !!filters.search.trim() || show !== 'all' || supplierId !== null || !!days.start || !!days.end;
  useStartIn(() => searchField.current);

  const latest = useRef(0);
  const load = useCallback(async () => {
    const request = ++latest.current;
    try {
      const result = await api.purchases.getAll({ ...JSON.parse(asked), page, limit: PAGE_SIZE });
      if (request !== latest.current) return;
      if (page > 1 && result.data.length === 0) { setPage(Math.max(1, result.totalPages)); return; }
      setFound({ ...result, search });
      setError('');
    } catch (err) {
      if (request === latest.current) setError((err as Error).message);
    }
  }, [asked, page, search]);
  const loadParked = useCallback(() => {
    if (onParked) api.purchases.getAllPendingItems({ limit: 1 }).then(({ total }) => setParked(total), () => undefined);
  }, [onParked]);

  useEffect(() => { void load(); loadParked(); }, [load, loadParked, changes]);
  useEffect(() => { setPage(1); }, [asked]);
  const reload = () => { void load(); loadParked(); };
  useLiveRefresh(reload, REFRESH_SECONDS, true);

  const change = (some: Partial<InvoiceFilters>) => onFilters({ ...filters, ...some });
  const invoices = found?.data ?? [];

  async function print() {
    let all: Purchase[];
    try {
      all = await allPages((part) => api.purchases.getAll({ ...JSON.parse(asked), ...part }));
    } catch (err) {
      toast.error((err as Error).message);
      return;
    }
    const sum = (of: (p: Purchase) => number) => formatAmount(all.reduce((total, p) => total + of(p), 0));
    printHtml(html`
      <div class="header">
        <div><h2>${t('Invoices')}</h2><p>${dayText(days.start) || '…'} – ${dayText(days.end || todayLocalISO())}</p></div>
        <p>SDG</p>
      </div>
      <table>
        <thead><tr><th>#</th><th>${t('Supplier')}</th><th>${t('Invoice Number')}</th><th>${t('Date')}</th><th>${t('Total')}</th><th>${t('Paid')}</th><th>${t('Left to pay')}</th><th>${t('Due Date')}</th></tr></thead>
        <tbody>${all.map((p, i) => html`<tr>
          <td>${i + 1}</td><td>${p.supplier_name ?? t('Without a supplier')}</td><td>${displayInvoiceId(p)}</td><td style="white-space:nowrap">${dayText(p.purchase_date)}</td>
          <td class="num">${formatAmount(p.total_amount)}</td><td class="num">${formatAmount(p.total_paid)}</td><td class="num">${leftOn(p) > 0 ? formatAmount(leftOn(p)) : '–'}</td><td>${dayText(p.next_due)}</td>
        </tr>`)}</tbody>
        <tfoot><tr><th colspan="4">${t('Totals')}</th><th class="num">${sum((p) => p.total_amount)}</th><th class="num">${sum((p) => p.total_paid)}</th><th class="num">${sum(leftOn)}</th><th></th></tr></tfoot>
      </table>`);
  }

  async function edit(p: Purchase) {
    setEditing(await actions.whole(p.id));
  }

  const shows: Array<[Show, string]> = [['all', t('All')], ['open', t('Unpaid')], ['partial', t('Partly paid')], ['late', t('Late')], ['paid', t('Paid')]];

  return (
    <div className="flex h-full flex-col gap-3 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-44 flex-1">
          <Search className="pointer-events-none absolute start-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            ref={searchField} value={filters.search} onChange={(e) => change({ search: e.target.value })} className="px-8"
            placeholder={t('Invoice number or supplier')} aria-label={t('Search')}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && invoices.length === 1 && found?.search === filters.search.trim()) {
                e.preventDefault(); // or the same Enter presses the first button of the opened invoice
                onOpen(invoices[0]);
              } else if (e.key === 'Escape' && filters.search) { e.stopPropagation(); change({ search: '' }); }
            }}
          />
          {filters.search && (
            <button type="button" className="absolute end-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
              aria-label={t('Clear')} onClick={() => { change({ search: '' }); searchField.current?.focus(); }}><X className="h-4 w-4" /></button>
          )}
        </div>
        <div className="flex rounded-md border p-0.5">
          {shows.map(([id, label]) => (
            <button key={id} type="button" aria-pressed={show === id} onClick={() => change({ show: id })}
              className={cn('h-8 rounded px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', show === id ? 'bg-primary text-primary-foreground' : 'hover:bg-muted')}>
              {label}
            </button>
          ))}
        </div>
        <Combobox
          value={supplierId === null ? EVERY : String(supplierId)} onValueChange={(id) => change({ supplierId: id === EVERY ? null : Number(id) })}
          options={(suppliers ?? []).map((s) => ({ value: String(s.id), label: s.name }))} allOption={t('All Suppliers')} allValue={EVERY}
          className={cn('w-44', supplierId !== null && 'border-primary text-primary')} contentClassName="w-64"
        />
        {onByProduct && <Button variant="outline" className="gap-1.5 font-normal" onClick={onByProduct}><PackageSearch className="h-4 w-4" />{t('By product')}</Button>}
        <Popover>
          <PopoverTrigger asChild>
            <Button variant="outline" className={cn('gap-1.5 font-normal', (days.start || days.end) && 'border-primary text-primary')}>
              <CalendarDays className="h-4 w-4" />
              {days.start || days.end ? <bdi>{dayText(days.start) || '…'} – {dayText(days.end) || '…'}</bdi> : t('All days')}
            </Button>
          </PopoverTrigger>
          <PopoverContent align="end" className="w-[21rem] space-y-3">
            <DateRangeField value={days} onChange={(range) => change({ days: range })} />
            {(days.start || days.end) && <Button variant="outline" size="sm" className="h-9 w-full" onClick={() => change({ days: ALL_INVOICES.days })}>{t('All days')}</Button>}
          </PopoverContent>
        </Popover>
        <Button variant="outline" size="icon" title={t('Print this list')} aria-label={t('Print this list')} disabled={invoices.length === 0} onClick={() => void print()}><Printer className="h-4 w-4" /></Button>
      </div>

      {parked > 0 && (
        <div className="flex items-center gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-sm">
          <Bookmark className="h-4 w-4 shrink-0 text-amber-700 dark:text-amber-400" />
          <span>{t('Set aside, and not in the stock yet: {{count}}', { count: parked })}</span>
          <Button variant="outline" size="sm" className="ms-auto h-9" onClick={onParked}>{t('Parked Items')}</Button>
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-auto rounded-md border [&>div]:overflow-visible">
        {!found ? (
          error
            ? <div className="space-y-3 py-12 text-center text-sm text-muted-foreground"><p>{error}</p><Button variant="outline" onClick={reload}>{t('Try again')}</Button></div>
            : <div className="space-y-2 p-4">{[1, 2, 3, 4, 5, 6].map((i) => <Skeleton key={i} className="h-10 w-full" />)}</div>
        ) : invoices.length === 0 ? (
          <div className="flex h-full min-h-48 flex-col items-center justify-center gap-3 text-muted-foreground">
            <FileText className="h-10 w-10 opacity-30" />
            <p>{isFiltered ? t('No invoices found') : t('No invoices yet')}</p>
            {isFiltered
              ? <Button variant="outline" onClick={() => onFilters(ALL_INVOICES)}>{t('Show all invoices')}</Button>
              : onNew && <Button onClick={onNew}>{t('New invoice')}</Button>}
          </div>
        ) : (
          <Table>
            <TableHeader className="sticky top-0 z-10 bg-background">
              <TableRow>
                <TableHead className="w-10 text-center">#</TableHead>
                <TableHead>{t('Supplier')}</TableHead>
                <TableHead>{t('Invoice Number')}</TableHead>
                <TableHead>{t('Date')}</TableHead>
                <TableHead className="text-end">{t('Total')} <span className="font-normal">SDG</span></TableHead>
                <TableHead className="text-end">{t('Paid')}</TableHead>
                <TableHead className="text-end">{t('Left to pay')}</TableHead>
                <TableHead className="ps-6">{t('Due')}</TableHead>
                <TableHead className="w-44" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {invoices.map((p, i) => {
                const left = leftOn(p);
                return (
                  <TableRow key={p.id} className="cursor-pointer hover:bg-muted/50" onClick={() => onOpen(p)}>
                    <TableCell className="text-center tabular-nums text-muted-foreground">{(page - 1) * PAGE_SIZE + i + 1}</TableCell>
                    <TableCell className="min-w-40">{p.supplier_name ? <span className="line-clamp-2"><bdi>{p.supplier_name}</bdi></span> : <span className="text-muted-foreground">{t('Without a supplier')}</span>}</TableCell>
                    <TableCell>
                      <button type="button" className="inline-flex max-w-48 items-center gap-1.5 rounded-sm text-start font-medium hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        onClick={(e) => { e.stopPropagation(); onOpen(p); }}>
                        <bdi className="truncate">{displayInvoiceId(p)}</bdi>
                        {!!p.pending_items_count && <Bookmark className="h-3.5 w-3.5 shrink-0 fill-current text-amber-600 dark:text-amber-400" aria-label={t('Has parked items')} />}
                      </button>
                    </TableCell>
                    <TableCell className="tabular-nums">{dayText(p.purchase_date)}</TableCell>
                    <TableCell className="text-end tabular-nums">{formatAmount(p.total_amount)}</TableCell>
                    <TableCell className="text-end tabular-nums text-muted-foreground">{formatAmount(p.total_paid)}</TableCell>
                    <TableCell className="text-end font-medium tabular-nums">{left > 0 ? formatAmount(left) : '–'}</TableCell>
                    <TableCell className="ps-6">{left > 0 ? <DueDay day={p.next_due ?? todayLocalISO()} alertDays={p.alert_days_before} /> : <span className="text-success">{t('Paid')}</span>}</TableCell>
                    <TableCell onClick={(e) => e.stopPropagation()}>
                      <div className="flex items-center justify-end gap-1">
                        {onPay && left > 0 && <Button size="sm" variant="outline" className="h-9 px-4" onClick={() => onPay(p)}>{t('Pay')}</Button>}
                        {mayEdit && <Button variant="ghost" size="icon" className="h-9 w-9" aria-label={t('Edit')} title={t('Edit')} onClick={() => void edit(p)}><Pencil className="h-4 w-4" /></Button>}
                        <Button variant="ghost" size="icon" className="h-9 w-9" aria-label={t('Print')} title={t('Print')} onClick={() => void actions.print(p.id)}><Printer className="h-4 w-4" /></Button>
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button variant="ghost" size="icon" className="h-9 w-9" aria-label={t('More')} title={t('More')}><MoreVertical className="h-4 w-4" /></Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end" className="[&>[role=menuitem]]:min-h-9 [&>[role=menuitem]]:gap-2.5">
                            {mayManage && <DropdownMenuItem onSelect={() => setAdding(p)}><PackagePlus className="h-4 w-4" />{t('Add products')}</DropdownMenuItem>}
                            {mayManage && p.supplier_id !== null && <DropdownMenuItem onSelect={() => setMerging(p)}><GitMerge className="h-4 w-4" />{t('Merge with another invoice')}</DropdownMenuItem>}
                            <DropdownMenuItem onSelect={() => void actions.saveAsFile(p.id)}><FileDown className="h-4 w-4" />{t('Save as a file')}</DropdownMenuItem>
                            {actions.canRemove(p) && (
                              <>
                                <DropdownMenuSeparator />
                                <DropdownMenuItem className="text-destructive focus:text-destructive" onSelect={() => void actions.remove(p).then((gone) => { if (gone) reload(); })}><Trash2 className="h-4 w-4" />{t('Delete')}</DropdownMenuItem>
                              </>
                            )}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </div>

      {found && found.total > 0 && (
        <div className="flex items-center justify-between gap-3">
          <span className="text-xs text-muted-foreground">{t('Invoices: {{count}}', { count: found.total })}</span>
          <PageTurner page={page} pages={found.totalPages} onPageChange={setPage} />
        </div>
      )}

      {editing && <EditPurchaseDialog purchase={editing} onOpenChange={(open) => { if (!open) setEditing(null); }} onSaved={reload} />}
      {merging && <MergeInvoiceDialog purchase={merging} open onOpenChange={(open) => { if (!open) setMerging(null); }} onMerged={reload} />}
      {adding && <AddItemsDialog purchaseId={adding.id} purchaseNumber={displayInvoiceId(adding)} onClose={() => setAdding(null)} onAdded={() => { setAdding(null); reload(); }} />}
    </div>
  );
}

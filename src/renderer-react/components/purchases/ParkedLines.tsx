import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { ArrowLeft, Bookmark, Download, Loader2, PackagePlus, Pencil, Search, Trash2 } from 'lucide-react';
import { api } from '@/api';
import type { EnrichedPendingItem, PaginatedResult } from '@/api/types';
import { useApiCall } from '@/api/hooks';
import { useDebounce } from '@/hooks/useDebounce';
import { invalidateProducts } from '@/stores/products.store';
import { cn, displayInvoiceId, formatAmount, formatCost, formatExpiryMMYY, formatQuantity } from '@/lib/utils';
import { saveSheet } from '@/lib/spreadsheet';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Combobox } from '@/components/ui/combobox';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { PageTurner } from '@/components/ui/data-pagination';
import { Input } from '@/components/ui/input';
import { Progress } from '@/components/ui/progress';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { editedParkedLine, parkedLineToRaw, readParkedLine, toPurchaseItem, type ParkedLine } from './lines';
import { LineDialog } from './LineDialog';
import { todayLocalISO } from '../../../core/common/dates';
import { lineTotal } from '../../../core/common/purchase-lines';

const PAGE_SIZE = 50;
const ALL = 'all';

const lineOf = (item: EnrichedPendingItem) => readParkedLine(item.raw_data, item.notes);

async function saveAsExcel(items: EnrichedPendingItem[], file: string) {
  const headings = [
    'Name', 'Generic Name', 'Qty', 'Cost/Unit', 'Sell Price', 'Sell Price (Small)',
    'Expiry', 'Batch #', 'Base Unit', 'Small Unit', 'Conv Factor',
    'Category', 'Barcode', 'Notes', 'Invoice #', 'Supplier',
  ];
  const rows = items.map((item) => {
    const line = lineOf(item);
    return [
      line.name, line.genericName, line.quantity, line.costPerParent, line.sellPrice, line.sellPriceChild,
      line.expiryDate, line.batchNumber, line.parentUnit, line.childUnit, line.convFactor,
      line.categoryName, line.barcode, line.notes, item.purchase_number, item.supplier_name ?? '',
    ];
  });
  await saveSheet({ file, sheet: 'Parked Items', headings, rows });
}

/** Lines of invoices that were set aside because something about them wasn't clear yet. Their goods aren't in the stock. */
export function ParkedLines({ onBack }: { onBack: () => void }) {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const { data: suppliers } = useApiCall(() => api.suppliers.getAll(), []);
  const [search, setSearch] = useState('');
  const [supplierId, setSupplierId] = useState(ALL);
  const [page, setPage] = useState(1);
  const [found, setFound] = useState<PaginatedResult<EnrichedPendingItem> | null>(null);
  const [ticked, setTicked] = useState<ReadonlySet<number>>(new Set());
  const [editing, setEditing] = useState<EnrichedPendingItem | null>(null);
  /** Several lines, one after the other. */
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const searched = useDebounce(search.trim(), 300);

  const load = useCallback(async () => {
    try {
      const result = await api.purchases.getAllPendingItems({
        page, limit: PAGE_SIZE, ...(searched && { search: searched }), ...(supplierId !== ALL && { supplier_id: Number(supplierId) }),
      });
      if (page > 1 && result.data.length === 0) { setPage(Math.max(1, result.totalPages)); return; }
      setFound(result);
      setTicked(new Set());
    } catch (err) {
      toast.error((err as Error).message);
    }
  }, [page, searched, supplierId]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { setPage(1); }, [searched, supplierId]);

  const items = found?.data ?? [];
  const chosen = items.filter(({ id }) => ticked.has(id));

  async function save(line: ParkedLine) {
    if (!editing) return;
    try {
      await api.purchases.updatePendingItem(editing.id, parkedLineToRaw(editedParkedLine(lineOf(editing), line)), line.notes || null);
      setEditing(null);
      toast.success(t('Parked item updated'));
      void load();
    } catch (err) {
      toast.error((err as Error).message);
    }
  }

  /** What fails doesn't stop the others. Returns how many failed, and why the last one did. */
  async function each(list: EnrichedPendingItem[], change: (item: EnrichedPendingItem) => Promise<unknown>): Promise<{ failed: number; why: string }> {
    let failed = 0;
    let why = '';
    for (const [i, item] of list.entries()) {
      setProgress({ done: i, total: list.length });
      try {
        await change(item);
      } catch (err) {
        failed++;
        why = (err as Error).message;
      }
    }
    setProgress(null);
    void load();
    return { failed, why };
  }

  async function addToStock(list: EnrichedPendingItem[]) {
    const ready = list.filter((item) => lineOf(item).name.trim() && lineOf(item).expiryDate);
    const names = list.filter((item) => !ready.includes(item)).map((item) => lineOf(item).name || t('Unnamed'));
    if (names.length > 0) toast.warning(t('Name or expiry date is missing: {{names}}', { names: names.slice(0, 3).join(', ') + (names.length > 3 ? ' …' : '') }));
    if (ready.length === 0) return;
    const { failed, why } = await each(ready, (item) => api.purchases.completePendingItem(item.id, toPurchaseItem(lineOf(item))));
    invalidateProducts();
    if (failed === 0) toast.success(t('Added to the stock: {{count}}', { count: ready.length }));
    else toast.error(ready.length === 1 ? why : t('Added to the stock: {{count}}. Not possible: {{failed}}', { count: ready.length - failed, failed }));
  }

  async function remove(list: EnrichedPendingItem[]) {
    const description = list.length === 1 ? t('Remove this parked item permanently?') : t('Delete {{count}} parked items permanently?', { count: list.length });
    if (!await confirm({ description, confirmLabel: t('Delete'), destructive: true })) return;
    const { failed, why } = await each(list, (item) => api.purchases.deletePendingItem(item.id));
    if (failed === 0) toast.success(t('Parked item removed'));
    else toast.error(why);
  }

  async function addAll() {
    if (await confirm({ description: t('Complete all {{count}} parked items?', { count: items.length }) })) void addToStock(items);
  }

  const tick = (id: number, on: boolean) => setTicked((before) => {
    const next = new Set(before);
    if (on) next.add(id); else next.delete(id);
    return next;
  });

  return (
    <div className="flex h-full flex-col gap-3 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="sm" className="h-9 gap-1.5" onClick={onBack}><ArrowLeft className="h-4 w-4" />{t('All Invoices')}</Button>
        <h2 className="me-2 text-base font-semibold">{t('Parked Items')}</h2>
        <div className="relative min-w-48 flex-1">
          <Search className="pointer-events-none absolute start-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input autoFocus value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('Search item, invoice, supplier...')} aria-label={t('Search')} className="ps-8"
            onKeyDown={(e) => { if (e.key === 'Escape') { if (search) setSearch(''); else onBack(); } }} />
        </div>
        <Combobox
          value={supplierId} onValueChange={setSupplierId} allOption={t('All Suppliers')} allValue={ALL}
          options={(suppliers ?? []).map((s) => ({ value: String(s.id), label: s.name }))} className="w-48"
        />
        <Button variant="outline" size="sm" className="h-9 gap-1.5" disabled={items.length === 0} onClick={() => void saveAsExcel(items, `Parked-items-${todayLocalISO()}.xlsx`)}>
          <Download className="h-4 w-4" />{t('Export to Excel')}
        </Button>
      </div>

      <div className="flex min-h-9 flex-wrap items-center gap-2 text-sm">
        {progress ? (
          <><Loader2 className="h-4 w-4 animate-spin" /><span className="tabular-nums">{progress.done} / {progress.total}</span><Progress value={(progress.done / progress.total) * 100} className="h-1.5 flex-1" /></>
        ) : chosen.length > 0 ? (
          <>
            <span className="font-medium">{t('{{count}} item(s) selected', { count: chosen.length })}</span>
            <Button size="sm" className="h-9 gap-1.5" onClick={() => void addToStock(chosen)}><PackagePlus className="h-4 w-4" />{t('Add to stock')}</Button>
            <Button size="sm" variant="outline" className="h-9 gap-1.5 text-destructive" onClick={() => void remove(chosen)}><Trash2 className="h-4 w-4" />{t('Delete')}</Button>
            <Button size="sm" variant="ghost" className="h-9" onClick={() => setTicked(new Set())}>{t('Clear Selection')}</Button>
          </>
        ) : items.length > 0 && (
          <>
            <span className="text-muted-foreground">{t('Something was still unclear about these. Their goods are not in the stock yet.')}</span>
            {items.length > 1 && <Button size="sm" variant="outline" className="ms-auto h-9" onClick={() => void addAll()}>{t('Add all of them to the stock')}</Button>}
          </>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-auto rounded-md border [&>div]:overflow-visible">
        {!found ? (
          <div className="space-y-2 p-4">{[1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-12 w-full" />)}</div>
        ) : items.length === 0 ? (
          <div className="flex h-full min-h-48 flex-col items-center justify-center gap-2 text-muted-foreground">
            <Bookmark className="h-10 w-10 opacity-30" />
            <p>{t('No parked items found')}</p>
          </div>
        ) : (
          <Table>
            <TableHeader className="sticky top-0 z-10 bg-background">
              <TableRow>
                <TableHead className="w-10">
                  <input type="checkbox" className="h-4 w-4 cursor-pointer accent-primary" aria-label={t('Select all')} disabled={!!progress}
                    checked={chosen.length === items.length} onChange={(e) => setTicked(new Set(e.target.checked ? items.map(({ id }) => id) : []))} />
                </TableHead>
                <TableHead className="w-10 text-center">#</TableHead>
                <TableHead>{t('Product')}</TableHead>
                <TableHead>{t('Invoice')}</TableHead>
                <TableHead>{t('Supplier')}</TableHead>
                <TableHead className="text-end">{t('Qty')}</TableHead>
                <TableHead className="text-end">{t('Cost')}</TableHead>
                <TableHead className="text-end">{t('Total')}</TableHead>
                <TableHead>{t('Expiry')}</TableHead>
                <TableHead>{t('Notes')}</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((item, i) => {
                const line = lineOf(item);
                return (
                  <TableRow key={item.id} className={cn(ticked.has(item.id) && 'bg-primary/5')}>
                    <TableCell>
                      <input type="checkbox" className="h-4 w-4 cursor-pointer accent-primary" aria-label={line.name} disabled={!!progress}
                        checked={ticked.has(item.id)} onChange={(e) => tick(item.id, e.target.checked)} />
                    </TableCell>
                    <TableCell className="text-center tabular-nums text-muted-foreground">{(page - 1) * PAGE_SIZE + i + 1}</TableCell>
                    <TableCell className="min-w-44">
                      <span className="line-clamp-2 font-medium"><bdi>{line.name || t('Unnamed')}</bdi></span>
                      {line.matchedProductId && (
                        <span className="flex items-center gap-1 text-xs"><Badge className="shrink-0 text-[10px]">{t('Existing')}</Badge><bdi>{line.matchedProductName}</bdi></span>
                      )}
                      {line.genericName && <bdi className="block text-xs text-muted-foreground">{line.genericName}</bdi>}
                    </TableCell>
                    <TableCell className="whitespace-nowrap"><bdi>{displayInvoiceId(item)}</bdi></TableCell>
                    <TableCell>{item.supplier_name ? <bdi>{item.supplier_name}</bdi> : t('Without a supplier')}</TableCell>
                    <TableCell className="whitespace-nowrap text-end tabular-nums">{formatQuantity(Math.round(line.quantity * line.convFactor), line.parentUnit, line.childUnit, line.convFactor)}</TableCell>
                    <TableCell className="text-end tabular-nums">{line.costPerParent > 0 ? formatCost(line.costPerParent, '').trim() : '–'}</TableCell>
                    <TableCell className="text-end tabular-nums">{line.costPerParent > 0 ? formatAmount(lineTotal(line.quantity, line.costPerParent)) : '–'}</TableCell>
                    <TableCell className="tabular-nums"><bdi>{formatExpiryMMYY(line.expiryDate) || '–'}</bdi></TableCell>
                    <TableCell className="max-w-40 truncate text-xs text-muted-foreground" title={line.notes}>{line.notes || '–'}</TableCell>
                    <TableCell>
                      <div className="flex items-center justify-end gap-0.5">
                        <Button size="sm" variant="outline" className="h-9" disabled={!!progress} onClick={() => void addToStock([item])}>{t('Add to stock')}</Button>
                        <Button size="icon" variant="ghost" className="h-9 w-9" title={t('Edit')} aria-label={t('Edit')} disabled={!!progress} onClick={() => setEditing(item)}><Pencil className="h-4 w-4" /></Button>
                        <Button size="icon" variant="ghost" className="h-9 w-9" title={t('Export to Excel')} aria-label={t('Export to Excel')} onClick={() => void saveAsExcel([item], `Parked-item-${item.id}.xlsx`)}><Download className="h-4 w-4" /></Button>
                        <Button size="icon" variant="ghost" className="h-9 w-9 text-destructive" title={t('Delete')} aria-label={t('Delete')} disabled={!!progress} onClick={() => void remove([item])}><Trash2 className="h-4 w-4" /></Button>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </div>
      <PageTurner page={page} pages={found?.totalPages ?? 1} onPageChange={setPage} className="justify-end" />

      <LineDialog line={editing && lineOf(editing)} title={t('Edit Parked Item')} onClose={() => setEditing(null)} onSave={save} />
    </div>
  );
}

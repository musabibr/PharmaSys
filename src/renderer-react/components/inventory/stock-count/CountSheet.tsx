import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { ArrowLeft, Check, ClipboardList, Info, MoreVertical, Plus, Printer, RotateCcw, Search, X } from 'lucide-react';
import { api } from '@/api';
import type { CountableProduct, CycleCountItem, Product } from '@/api/types';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { DataPagination } from '@/components/ui/data-pagination';
import {
  DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Progress } from '@/components/ui/progress';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useAnyPermission, useIsAdmin, usePermission } from '@/hooks/usePermission';
import { useStable } from '@/hooks/useStable';
import { COUNT_STATUS_LABELS } from '@/lib/labels';
import { STOCK_COUNT_PERMISSIONS } from '@/lib/permissions';
import { cn, formatCurrency, formatDate, pageOf } from '@/lib/utils';
import { useAuthStore } from '@/stores/auth.store';
import { BatchForm } from '../BatchForm';
import { hasBarcode, otherNames } from '../../../../core/common/product-names';
import { searchProducts } from '../../../../core/common/product-search';
import { CountRow, type Outcome } from './CountRow';
import { FinishCountDialog } from './FinishCountDialog';
import { FinishPart } from './FinishPart';
import { PaperListDialog } from './PaperListDialog';
import { found as isFound, matches, newestFirst, rowsToShow, totalsOf, type RowFilter } from './count';
import type { Answer } from './doubts';
import { printCount } from './print-count';
import { packSize, quantityText, scannedInto } from './quantities';
import { partName } from './round';
import { useCorrection } from './useCorrection';
import { useCount } from './useCount';

const ROWS = 25;
/** Products offered below the rows because they are not in the count. */
const OFFERED = 5;

/** How this computer shows counts. */
interface View {
  /** Every scan counts one pack, instead of asking how many there are. */
  scanOne: boolean;
  /** Hide what the system expects. */
  blind: boolean;
}
const VIEW_KEY = 'pharmasys-stock-count-view';

function useView(): [View, (change: Partial<View>) => void] {
  const [view, setView] = useState<View>(() => {
    try { return { scanOne: false, blind: false, ...JSON.parse(localStorage.getItem(VIEW_KEY) ?? '{}') }; }
    catch { return { scanOne: false, blind: false }; }
  });
  const change = (part: Partial<View>) => {
    const next = { ...view, ...part };
    setView(next);
    try { localStorage.setItem(VIEW_KEY, JSON.stringify(next)); } catch { /* kept until the page is left */ }
  };
  return [view, change];
}

interface Props {
  id: number;
  /** Back to the list, or for a part of a full count to the map. */
  onBack: () => void;
  onOpenCount: (countId: number) => void;
}

/** One stock count: enter what is on the shelves, see what differs, and finish it. */
export function CountSheet({ id, onBack, onOpenCount }: Props) {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const { count, error, load, record, confirm: answer, clear, remove, addToEarlier, correct, addProduct, finish, cancel, reopen } = useCount(id);
  const me = useAuthStore((s) => s.currentUser);
  const open = count?.status === 'in_progress';
  const isWalk = count?.kind === 'walk';
  /** A part of a full count, or a walk along its shelves: from the map and back to it. */
  const ofRound = !!count && (count.part_id !== null || isWalk);
  /** An administrator has given the part to somebody else, or gone on with it. */
  const isTaken = open && count.part_id !== null && count.assigned_to !== me?.id;
  const canCount = useAnyPermission(STOCK_COUNT_PERMISSIONS);
  const editable = canCount && open && !isTaken;
  const canViewCosts = usePermission('inventory.view_costs');
  const canAddBatch = usePermission('inventory.batches.manage');
  const isAdmin = useIsAdmin();
  const [view, setView] = useView();
  const blind = view.blind && open;
  const showValue = canViewCosts && !blind;

  const items = useMemo(() => count?.items ?? [], [count]);
  const totals = useMemo(() => totalsOf(items), [items]);

  // ─── Which rows are on screen ──────────────────────────────────────────────
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<{ rows: RowFilter; times: number }>({ rows: 'all', times: 0 });
  const [page, setPage] = useState(1);
  // Decided when the filter, the search or the products change, not with every
  // entry: a row that leaves "To count" right after it was counted would pull
  // the next ones up under the cursor.
  const shown = useMemo(
    () => (isWalk ? newestFirst : (all: CycleCountItem[]) => all)(rowsToShow(items, filter.rows, search)).map((item) => item.id),
    [items.length, filter, search, isWalk] // eslint-disable-line react-hooks/exhaustive-deps
  );
  const byId = useMemo(() => new Map(items.map((item) => [item.id, item])), [items]);
  const { rows, page: current, pages } = pageOf(shown, page, ROWS);
  const showRows = (next: RowFilter) => { setFilter(({ times }) => ({ rows: next, times: times + 1 })); setSearch(''); setPage(1); };

  // ─── Finding products ──────────────────────────────────────────────────────
  const [products, setProducts] = useState<CountableProduct[]>([]);
  useEffect(() => {
    if (editable) api.cycleCounts.getProducts().then(setProducts).catch(() => { /* only products of this count can be found then */ });
  }, [editable]);
  const inCount = useMemo(() => new Map(items.map((item) => [item.product_id, item])), [items]);
  /** Product by barcode, those of the count first. */
  const byBarcode = useMemo(() => {
    const map = new Map<string, number>();
    const known = [...items.map((item) => ({ ...item, id: item.product_id })), ...products];
    for (const product of known) for (const code of [product.barcode?.trim(), ...otherNames(product)]) if (code && !map.has(code)) map.set(code, product.id);
    return map;
  }, [items, products]);
  const notInCount = (text: string) => products.filter((p) => !inCount.has(p.id) && matches(text, p.name, p.generic_name, p.barcode, p.other_names));
  const others = useMemo(() => {
    const text = search.trim();
    if (!editable || text.length < 2) return [];
    const exact = notInCount(text);
    if (exact.length > 0 || items.some((item) => isFound(text, item))) return exact;
    return searchProducts(products, text).products.filter((p) => !inCount.has(p.id));
  }, [editable, search, products, inCount]); // eslint-disable-line react-hooks/exhaustive-deps

  // ─── Moving through the rows ───────────────────────────────────────────────
  const searchField = useRef<HTMLInputElement>(null);
  const table = useRef<HTMLDivElement>(null);
  /** The row to put the cursor in as soon as it is on screen. */
  const wanted = useRef<number | null>(null);

  const toSearch = () => { searchField.current?.focus(); searchField.current?.select(); };
  const enterRow = () => {
    const field = table.current?.querySelector<HTMLInputElement>(`[data-row="${wanted.current}"] input`);
    if (!field) return;
    wanted.current = null;
    field.focus();
  };
  useEffect(() => { if (wanted.current !== null) enterRow(); });
  const goTo = (itemId: number) => { wanted.current = itemId; enterRow(); };

  /** With Enter to the next row, but back to the search when the product was looked up. */
  const onMove = useStable((item: CycleCountItem, step: 1 | -1, done: boolean) => {
    if (done && isWalk) { setSearch(''); toSearch(); return; }
    const at = shown.indexOf(item.id) + step;
    if ((done && (view.scanOne || search.trim())) || at < 0 || at >= shown.length) { toSearch(); return; }
    setPage(Math.floor(at / ROWS) + 1);
    goTo(shown[at]);
  });

  // ─── Entries ───────────────────────────────────────────────────────────────
  /** While a paper list is typed in: when its numbers were counted. */
  const [paperTime, setPaperTime] = useState<string | null>(null);
  const [askingPaperTime, setAskingPaperTime] = useState(false);
  const at = paperTime ?? undefined;
  const report = (err: unknown) => { toast.error((err as Error).message); };

  const onSave = useStable(async (item: CycleCountItem, quantity: number, add: boolean, seen: string | null): Promise<Outcome> => {
    try {
      const { row, other } = await record(item.id, quantity, { add, seen, at });
      if (other) {
        const values = { name: row.counted_by_username, product: row.product_name, quantity: quantityText(row.counted_quantity!, row) };
        toast.warning(seen // both corrected the same entry
          ? t('{{name}} has just counted {{product}} again: {{quantity}}. If that is wrong, enter yours once more.', values)
          : t('{{name}} has already counted {{product}}: {{quantity}}. Press Enter to add yours to it, or Escape to leave it.', values));
        goTo(item.id);
        return seen ? 'done' : 'taken';
      }
      return 'done';
    } catch (err) {
      report(err);
      load(); // someone else may have ended the count
      return 'failed';
    }
  });
  const onClear = useStable((item: CycleCountItem) => { clear(item.id).catch(report); });
  const onAnswer = useStable((item: CycleCountItem, given: Answer) => {
    const done = 'quantity' in given ? answer(item, given.quantity)
      : given.does === 'remove' ? remove(item.id)
      : addToEarlier(item.id).then((earlier) => {
        toast.success(t('{{product}}: {{quantity}} in all', { product: earlier.product_name, quantity: quantityText(earlier.counted_quantity!, earlier) }));
      });
    done.catch((err) => { report(err); load(); });
  });
  const onCorrect = useCorrection(correct, open);

  /** Something was found that the system has never had in stock. */
  const [found, setFound] = useState<{ item: CycleCountItem; product: Product } | null>(null);
  const onAddBatch = useStable((item: CycleCountItem) => {
    api.products.getById(item.product_id).then((product) => setFound({ item, product }), report);
  });

  /** Add a product to the count and go to it. */
  const add = (productId: number) => addProduct(productId).then((row) => goTo(row.id), report);

  /** The product with this barcode, also when it was registered after this page was opened. */
  const productWith = async (barcode: string) => {
    if (byBarcode.has(barcode)) return byBarcode.get(barcode);
    const fresh = await api.cycleCounts.getProducts();
    setProducts(fresh);
    return fresh.find((p) => hasBarcode(p, barcode))?.id;
  };

  /** Go to a product, which joins the count when it wasn't expected, or count one pack of it. */
  const goToProduct = async (productId: number, text: string, scanned: boolean) => {
    const row = inCount.get(productId) ?? await addProduct(productId);
    if (scanned && view.scanOne) {
      const { row: { counted_quantity } } = await record(row.id, packSize(row), { add: true, seen: null, at });
      if (document.activeElement !== searchField.current) toast.success(`${row.product_name}: ${quantityText(counted_quantity!, row)}`);
      return;
    }
    setSearch(text);
    setPage(1);
    goTo(row.id);
  };

  /** Enter in the search field, after a scan or a name. */
  const find = async (text: string) => {
    const named = byBarcode.has(text) ? [] : [...items.filter((row) => isFound(text, row)).map((row) => row.product_id), ...notInCount(text).map((p) => p.id)];
    if (named.length > 1 && !inCount.has(named[0])) { toast.info(t('Several products match. Choose one below.')); return; }
    const productId = named[0] ?? await productWith(text);
    if (productId === undefined && shown.length + others.length > 0) toast.info(t('There is no such name. Choose the right product below.'));
    else if (productId === undefined) toast.error(t('No product found for "{{text}}"', { text }));
    else await goToProduct(productId, text, named.length === 0);
  };

  const onScan = useStable((text: string) => {
    const { typed, barcode } = scannedInto(text, (code) => byBarcode.has(code));
    productWith(barcode).then((productId) => {
      if (productId !== undefined) return goToProduct(productId, barcode, true);
      toast.error(t('"{{text}}" is neither a whole number nor a known barcode', { text: barcode }));
    }).catch(report);
    return typed;
  });

  // ─── Ending it ─────────────────────────────────────────────────────────────
  const [finishing, setFinishing] = useState(false);
  const handleCancel = async () => {
    const yes = await confirm(ofRound ? {
      title: t('Throw away what was counted here?'),
      description: t('Products counted: {{n}}. They have to be counted again.', { n: totals.counted }),
      confirmLabel: t('Throw away'), cancelLabel: t('Keep counting'), destructive: true,
    } : {
      title: t('Cancel this count?'),
      description: t('Nothing that was counted changes the stock. You can open the count again if you need it.'),
      confirmLabel: t('Cancel the count'), cancelLabel: t('Keep counting'), destructive: true,
    });
    if (!yes) return;
    cancel().then(() => {
      if (!ofRound) { toast.success(t('Count cancelled')); return; }
      const undo = () => { api.cycleCounts.reopen(id).then(() => onOpenCount(id), report); };
      toast.success(t('Thrown away'), { action: { label: t('Undo'), onClick: undo } });
      onBack();
    }, report);
  };
  /** Back, without leaving a part behind that looks as if somebody were at it, or one that only has to be finished. */
  const handleBack = async () => {
    if (editable && ofRound && totals.counted === 0) await cancel().catch(() => undefined);
    else if (editable && count.part_id !== null && totals.counted === totals.products && !await confirm({
      title: t('Leave without finishing?'),
      description: t('Everything here is counted, but the stock is only corrected when the part is finished.'),
      confirmLabel: t('Leave'), cancelLabel: t('Stay here'),
    })) return;
    onBack();
  };
  const handleReopen = async (adjusted: boolean) => {
    const yes = await confirm({
      title: t('Open this count again?'),
      description: adjusted
        ? t('What it changed in stock is taken back until you finish it again. Sales and deliveries since then stay as they are.')
        : t('Everything that was counted is still there, and you can go on.'),
      confirmLabel: t('Open again'),
    });
    if (yes) reopen().then(() => { toast.success(t('The count is open again')); showRows('all'); }, report);
  };

  if (!count) {
    return (
      <div className="flex h-full flex-col gap-4 p-4">
        <Button variant="ghost" className="self-start" onClick={onBack}><ArrowLeft className="me-2 h-4 w-4" />{t('Back')}</Button>
        {error
          ? <div className="space-y-3 py-12 text-center text-sm text-muted-foreground"><p>{error}</p><Button variant="outline" onClick={load}>{t('Try again')}</Button></div>
          : <><Skeleton className="h-10 w-full" /><Skeleton className="h-64 w-full" /></>}
      </div>
    );
  }

  const left = totals.products - totals.counted;
  const chips: Array<[RowFilter, string, number]> = [['all', t('All'), totals.products]];
  if (!isWalk || left > 0) chips.push(['open', open ? t('To count') : t('Not counted'), left]);
  if (!isWalk) chips.push(['counted', t('Counted'), totals.counted]);
  if (open && (totals.toCheck > 0 || filter.rows === 'check')) chips.push(['check', t('To check'), totals.toCheck]);
  if (totals.leftOut > 0) chips.push(['left-out', t('Left out'), totals.leftOut]);
  if (!blind) chips.push(['shortage', t('Shortages'), totals.shortages], ['overage', t('Overages'), totals.overages]);

  return (
    <div className="flex h-full flex-col gap-3 p-4">
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="ghost" size="icon" onClick={handleBack} aria-label={ofRound ? t('Back to the map') : t('All counts')} title={ofRound ? t('Back to the map') : t('All counts')}><ArrowLeft className="h-5 w-5" /></Button>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h2 className="truncate text-lg font-semibold">{isWalk ? t('Scanned along the shelves') : ofRound ? <bdi>{partName(count)}</bdi> : count.name}</h2>
            <Badge variant={open ? 'default' : 'secondary'}>{t(COUNT_STATUS_LABELS[count.status])}</Badge>
            {count.status === 'completed' && count.adjusted !== null && (
              <span className="text-xs text-muted-foreground">{count.adjusted ? t('Stock adjusted') : t('Stock not changed')}</span>
            )}
          </div>
          <div className="mt-1 flex items-center gap-2 text-xs text-muted-foreground">
            {isWalk ? <span>{t('Products counted: {{n}}', { n: totals.counted })}</span> : (
              <>
                <Progress className="w-40" value={totals.products ? (100 * totals.counted) / totals.products : 0} />
                <span>{t('{{counted}} of {{products}} counted', { counted: totals.counted, products: totals.products })}</span>
              </>
            )}
            {ofRound && !isTaken && count.assigned_to !== me?.id && count.assigned_to_username && <span>· {count.assigned_to_username}</span>}
            {count.notes && <span className="truncate">· {count.notes}</span>}
            {!open && count.completed_at && <span>· {formatDate(count.completed_at.slice(0, 10))} {count.completed_at.slice(11, 16)}</span>}
          </div>
        </div>
        <Button variant="outline" size="icon" disabled={shown.length === 0} title={t('Print this list')} aria-label={t('Print this list')}
          onClick={() => printCount(count, shown.map((rowId) => byId.get(rowId)!), { open, blind, showValue, t })}>
          <Printer className="h-4 w-4" />
        </Button>
        {editable && (
          <>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="icon" aria-label={t('More')} title={t('More')}><MoreVertical className="h-4 w-4" /></Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuCheckboxItem checked={view.blind} onCheckedChange={(on) => { setView({ blind: on }); showRows('all'); }}>
                  {t('Hide what the system expects')}
                </DropdownMenuCheckboxItem>
                <DropdownMenuItem onSelect={() => setAskingPaperTime(true)}>{t('Enter a paper list')}</DropdownMenuItem>
                {(!ofRound || totals.counted > 0) && (
                  <><DropdownMenuSeparator /><DropdownMenuItem className="text-destructive" onSelect={handleCancel}>{ofRound ? t('Throw away what was counted here') : t('Cancel this count')}</DropdownMenuItem></>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
            {ofRound
              ? <FinishPart count={count} finish={finish} cancel={cancel} onShow={showRows} onLeave={onBack} onOpenCount={onOpenCount} />
              : <Button disabled={totals.counted === 0} onClick={() => { load(); setFinishing(true); }}><Check className="me-2 h-4 w-4" />{t('Finish count')}</Button>}
          </>
        )}
        {canCount && !open && !ofRound && (
          <Button variant="outline" onClick={() => handleReopen(!!count.adjusted)}><RotateCcw className="me-2 h-4 w-4" />{t('Open again')}</Button>
        )}
      </div>

      {ofRound && (isTaken || !open) && (
        <div className="flex items-center gap-3 rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-sm">
          <Info className="h-4 w-4 shrink-0 text-warning" />
          <span className="flex-1">
            {!open ? t('This part has been finished meanwhile.')
              : count.assigned_to_username ? t('{{name}} is counting this part now. What you have entered is kept.', { name: count.assigned_to_username })
              : t('An administrator has let somebody else count the rest of this part. What you have entered is kept.')}
          </span>
          <Button size="sm" variant="outline" className="h-7" onClick={onBack}>{t('Back to the map')}</Button>
        </div>
      )}

      {editable && paperTime && (
        <div className="flex items-center gap-3 rounded-md border border-primary/40 bg-primary/5 px-3 py-2 text-sm">
          <ClipboardList className="h-4 w-4 shrink-0 text-primary" />
          <span className="flex-1">
            {t('You are entering a paper list. Its numbers were counted on:')}{' '}
            <bdi className="font-medium">{formatDate(paperTime.slice(0, 10)).replace(/-/g, '/')} {paperTime.slice(11)}</bdi>
          </span>
          <Button size="sm" variant="outline" className="h-7" onClick={() => setPaperTime(null)}>{t('Done')}</Button>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="relative min-w-[16rem] flex-1">
          <Search className="pointer-events-none absolute start-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            ref={searchField}
            autoFocus
            className="pe-9 ps-8"
            placeholder={editable ? t('Scan a barcode or type a name, then press Enter') : t('Search product...')}
            value={search}
            onChange={(e) => { setSearch(e.target.value); setPage(1); }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && editable && search.trim()) { e.currentTarget.select(); find(search.trim()).catch(report); }
              if (e.key === 'Escape' && search) { e.stopPropagation(); setSearch(''); }
            }}
          />
          {search && (
            <button type="button" className="absolute end-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
              aria-label={t('Clear')} onClick={() => { setSearch(''); toSearch(); }}><X className="h-4 w-4" /></button>
          )}
        </div>
        {editable && (
          <label className="flex cursor-pointer items-center gap-2 text-sm">
            <Switch checked={view.scanOne} onCheckedChange={(on) => { setView({ scanOne: on }); toSearch(); }} />
            {t('Each scan counts one pack')}
          </label>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {chips.map(([name, label, number]) => {
          const active = filter.rows === name && !search.trim();
          return (
            <Button key={name} size="sm" variant={active ? 'secondary' : 'ghost'} aria-pressed={active}
              className={cn(name === 'check' && number > 0 && 'border border-warning/50 bg-warning/10')} onClick={() => showRows(name)}>
              {label}<span className="ms-1.5 tabular-nums text-muted-foreground">{number}</span>
            </Button>
          );
        })}
        {showValue && (totals.shortageValue > 0 || totals.overageValue > 0) && (
          <span className="ms-auto flex gap-4 text-sm">
            <span className="text-destructive">{t('Shortage')}: {formatCurrency(totals.shortageValue)}</span>
            <span className="text-success">{t('Overage')}: {formatCurrency(totals.overageValue)}</span>
          </span>
        )}
      </div>

      <Card className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <CardContent ref={table} className="min-h-0 flex-1 overflow-auto p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('Product')}</TableHead>
                {!blind && <TableHead className="text-end">{open ? t('In the system') : t('System Qty')}</TableHead>}
                <TableHead className="w-80">{t('Counted Qty')}</TableHead>
                {!blind && <TableHead className="text-end">{t('Difference')}</TableHead>}
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((rowId) => {
                const item = byId.get(rowId);
                return item && (
                  <CountRow key={rowId} item={item} open={open} editable={editable} blind={blind} showValue={showValue} showPart={isWalk}
                    asks={!view.scanOne || filter.rows === 'check'} onCorrect={!open && isAdmin ? onCorrect : undefined}
                    onSave={onSave} onClear={onClear} onAnswer={onAnswer} onAddBatch={canAddBatch ? onAddBatch : undefined} onScan={onScan} onMove={onMove} />
                );
              })}
              {rows.length === 0 && (
                <TableRow>
                  <TableCell colSpan={blind ? 2 : 4} className="py-8 text-center text-muted-foreground">
                    {search.trim() ? t('No product of this count matches your search')
                      : items.length ? t('Nothing here')
                      : isWalk ? t('Scan what is in front of you. The order does not matter.')
                      : ofRound ? t('Nothing is left to count in this part.')
                      : t('This count has no products yet. Scan the first one, or type its name.')}
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
          {others.length > 0 && (
            <div className="space-y-1 border-t p-3">
              <p className="text-xs text-muted-foreground">{t('Not in this count')}</p>
              {others.slice(0, OFFERED).map((p) => (
                <Button key={p.id} variant="ghost" size="sm" className="flex w-full justify-start" onClick={() => add(p.id)}>
                  <Plus className="me-2 h-4 w-4" />{p.name}
                </Button>
              ))}
              {others.length > OFFERED && <p className="ps-3 text-xs text-muted-foreground">{t('… and {{n}} more', { n: others.length - OFFERED })}</p>}
            </div>
          )}
        </CardContent>
      </Card>
      <div className="flex items-center justify-between gap-4">
        {editable && <p className="text-xs text-muted-foreground">{t('Enter saves and goes on. Arrow keys move between rows, + adds what you found in another place.')}</p>}
        <DataPagination className="flex-1 border-0 pt-0" page={current} totalPages={pages} total={shown.length} pageSize={ROWS} onPageChange={setPage} />
      </div>

      {finishing && (
        <FinishCountDialog items={items} showValue={canViewCosts}
          onShow={(which) => { setFinishing(false); showRows(which); }}
          onFinish={async (how) => { await finish(how); setPaperTime(null); showRows('all'); }} onClose={() => setFinishing(false)} />
      )}
      {askingPaperTime && (
        <PaperListDialog onStart={(time) => { setPaperTime(time); setAskingPaperTime(false); toSearch(); }} onClose={() => setAskingPaperTime(false)} />
      )}
      {found && (
        <BatchForm product={found.product} foundQuantity={found.item.counted_quantity ?? undefined} onClose={() => setFound(null)}
          // Counted once more, now that there is stock to compare it with.
          onSaved={() => { onSave(found.item, found.item.counted_quantity!, false, found.item.entered_at); }} />
      )}
    </div>
  );
}

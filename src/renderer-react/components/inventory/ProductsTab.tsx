import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { ArrowDownAZ, ChevronDown, ClockArrowDown, Copy, Download, PackagePlus, Plus, Search, Tags, Trash2, TrendingUp, Upload, X } from 'lucide-react';
import type { Category, Product, StockFilter, StockListPage, StockListRow } from '@/api/types';
import { api, localMessage } from '@/api';
import { useDebounce } from '@/hooks/useDebounce';
import { useLiveRefresh } from '@/hooks/useLiveRefresh';
import { usePermission } from '@/hooks/usePermission';
import { useRowsThatFit } from '@/hooks/useRowsThatFit';
import { useStable } from '@/hooks/useStable';
import { cn, formatAmount, isolated } from '@/lib/utils';
import { useAuthStore } from '@/stores/auth.store';
import { invalidateProducts } from '@/stores/products.store';
import { Button } from '@/components/ui/button';
import { Choice } from '@/components/ui/choice';
import { Combobox } from '@/components/ui/combobox';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { PageTurner } from '@/components/ui/data-pagination';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { BatchForm } from './BatchForm';
import { LookAlikesDialog, useLookAlikes } from './LookAlikes';
import { ProductExportDialog } from './ProductExportDialog';
import { ProductForm } from './ProductForm';
import { ProductImportDialog } from './ProductImportDialog';
import { CategoriesDialog } from './products/CategoriesDialog';
import { GRID, ROW, StockRow, type RowAction } from './products/StockRow';
import { keepView, startView, type View } from './products/view';

const REFRESH_SECONDS = 60;
const TYPING_MS = 200;
/** Long enough to read the message, notice the mistake and reach for the button. */
const SHOWN_MS = 12_000;
/** So many names are listed before products are deleted. */
const NAMES_SHOWN = 8;
const ALL = 'all';

type Open = { name: 'form' | 'merge' | 'receive'; product: Product | null } | { name: 'categories' | 'import' | 'export' | 'twice' };

/** The products of the shop: what they cost, how many are left, and which need somebody's attention. */
export function ProductsTab({ startWith }: { startWith?: string }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const visit = useLocation().key;
  const user = useAuthStore((s) => s.currentUser?.id ?? 0);
  const confirm = useConfirm();
  const canManage = usePermission('inventory.products.manage');
  const canDelete = usePermission('inventory.products.delete');
  const canImport = usePermission('inventory.products.bulk_import');
  const canPrice = usePermission('inventory.batches.manage');
  const canEditCategories = usePermission('inventory.categories.manage');
  const canOpen = usePermission('inventory.valuation');

  const [view, setView] = useState<View>(() => startView(user, visit, startWith));
  useEffect(() => keepView(user, visit, view), [user, visit, view]);
  const change = (part: Partial<View>) => setView((now) => ({ ...now, page: 1, ...part }));
  const search = useDebounce(view.search.trim(), TYPING_MS);

  const [categories, setCategories] = useState<Category[]>([]);
  const [list, setList] = useState<(StockListPage & { text: string }) | null>(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState<Open | null>(null);
  /** The products that are chosen to be deleted, while somebody chooses. */
  const [chosen, setChosen] = useState<Map<number, string> | null>(null);
  const [box, rows] = useRowsThatFit(ROW);
  const twice = useLookAlikes();
  const latest = useRef(0);

  const loadCategories = useCallback(() => { api.categories.getAll().then(setCategories, () => { /* the filter stays empty */ }); }, []);
  useEffect(loadCategories, [loadCategories]);

  const { show, category, newestFirst, page } = view;
  const load = useCallback(async () => {
    const mine = ++latest.current;
    try {
      const next = await api.products.getStockList({
        show: show ?? undefined, search: search || undefined, category_id: category ?? undefined, sort_by: newestFirst ? 'created_at' : 'name', page, limit: rows,
      });
      if (mine !== latest.current) return;
      setList({ ...next, text: search });
      setError('');
      // After something was deleted, or in a larger window.
      if (page > next.totalPages) setView((now) => ({ ...now, page: next.totalPages }));
    } catch (err) {
      if (mine === latest.current) setError(err instanceof Error ? err.message : String(err));
    }
  }, [show, search, category, newestFirst, page, rows]);
  useEffect(() => { void load(); }, [load]);
  useLiveRefresh(() => void load(), REFRESH_SECONDS, true);
  const changed = () => { invalidateProducts(); void load(); };

  // ── Deleting ──
  const isChoosing = chosen !== null;
  useEffect(() => {
    if (!isChoosing) return;
    const leave = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented) setChosen(null); };
    window.addEventListener('keydown', leave);
    return () => window.removeEventListener('keydown', leave);
  }, [isChoosing]);
  const choose = useStable((product: StockListRow) => setChosen((now) => {
    const next = new Map(now);
    if (!next.delete(product.id)) next.set(product.id, product.name);
    return next;
  }));

  async function putBack(ids: number[]) {
    try {
      for (const id of ids) await api.products.update(id, { is_active: 1 });
      toast.success(t('Undone. Everything is as before.'));
    } catch (err) {
      toast.error((err as Error).message);
    }
    changed();
  }

  async function remove(products: Map<number, string>) {
    const names = [...products.values()];
    const listed = [...names.slice(0, NAMES_SHOWN), ...(names.length > NAMES_SHOWN ? ['…'] : []), ''].join('\n');
    const isSure = await confirm({
      title: names.length === 1 ? t('Delete {{name}}?', { name: isolated(names[0]) }) : t('Delete {{count}} products?', { count: names.length }),
      description: `${names.length === 1 ? '' : `${listed}\n`}${t('They are gone from the till and the lists. What was sold and bought stays in the reports.')}`,
      confirmLabel: t('Delete'), destructive: true,
    });
    if (!isSure) return;
    try {
      const { deleted, errors } = await api.products.bulkDelete([...products.keys()]);
      for (const { id, reason } of errors) toast.error(`${products.get(id)}: ${localMessage(reason)}`);
      if (deleted.length > 0) {
        toast.success(t('Deleted: {{count}}', { count: deleted.length }), {
          duration: SHOWN_MS, action: canManage ? { label: t('Undo'), onClick: () => void putBack(deleted) } : undefined,
        });
      }
      setChosen(null);
    } catch (err) {
      toast.error((err as Error).message);
    }
    changed();
  }

  const act = useStable((product: StockListRow, action: RowAction) => {
    if (action === 'open') navigate(`/inventory/product/${product.id}`);
    if (action === 'edit') setOpen({ name: 'form', product });
    if (action === 'merge') setOpen({ name: 'merge', product });
    if (action === 'delete') void remove(new Map([[product.id, product.name]]));
  });
  const click = canOpen ? 'open' : canManage ? 'edit' : null;

  const filters = useMemo(() => {
    const counts = list?.counts;
    const all: Array<[StockFilter | null, string, number | undefined]> = [
      [null, t('All'), counts?.all], ['sold-out', t('Sold out'), counts?.['sold-out']], ['soon', t('Expires soon'), counts?.soon],
      ['slow', t('Hardly sold'), counts?.slow], ['no-price', t('No price'), counts?.['no-price']],
    ];
    return all.filter(([name, , count]) => !counts || name === show || (count !== undefined && (name !== 'no-price' || count > 0)));
  }, [list?.counts, show, t]);
  const more = [
    canImport && { icon: PackagePlus, name: t('Enter stock'), run: () => navigate('/inventory/quick-entry') },
    canPrice && { icon: TrendingUp, name: t('Change prices'), run: () => navigate('/inventory/price-update') },
    canImport && { icon: Upload, name: t('Import from Excel'), run: () => setOpen({ name: 'import' }) },
    canManage && { icon: Download, name: t('Export to Excel'), run: () => setOpen({ name: 'export' }) },
    canEditCategories && { icon: Tags, name: t('Categories'), run: () => setOpen({ name: 'categories' }) },
    canManage && { icon: Copy, name: twice > 0 ? t('Same product twice: {{count}}', { count: twice }) : t('Same product twice'), run: () => setOpen({ name: 'twice' }) },
    canDelete && { icon: Trash2, name: t('Delete several'), run: () => setChosen(new Map()), isLast: true },
  ].filter((entry) => !!entry);

  const first = (page - 1) * rows;
  const isEmptyShop = list?.counts.all === 0 && !list.text && !category;

  return (
    <div className="flex h-full flex-col gap-2.5 pt-2">
      <div className="flex items-center gap-2">
        <div data-tour="inv-search" className="flex min-w-0 flex-1 items-center gap-2">
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              className="h-11 px-9" value={view.search} placeholder={t('Search by name, active ingredient or barcode')} aria-label={t('Search')}
              onChange={(e) => change({ search: e.target.value })}
              onKeyDown={(e) => { if (e.key === 'Escape' && view.search) { e.preventDefault(); change({ search: '' }); } }}
            />
            {view.search && (
              <button type="button" aria-label={t('Clear')} onClick={() => change({ search: '' })} className="absolute end-1 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground hover:text-foreground">
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
          <Combobox
            className="h-11 w-52 shrink-0" value={category === null ? ALL : String(category)} onValueChange={(id) => change({ category: id === ALL ? null : Number(id) })}
            placeholder={t('All Categories')} searchPlaceholder={t('Search categories...')}
            options={[{ value: ALL, label: t('All Categories') }, ...categories.map((c) => ({ value: String(c.id), label: c.name }))]}
          />
        </div>
        {more.length > 0 && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button data-tour="inv-bulk-import" variant="outline" className="h-11 gap-1.5">{t('More')}<ChevronDown className="h-4 w-4" /></Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-56">
              {more.map(({ icon: Icon, name, run, isLast }) => (
                <div key={name}>
                  {isLast && more.length > 1 && <DropdownMenuSeparator />}
                  <DropdownMenuItem className="min-h-10 gap-2.5" onSelect={run}><Icon className="h-4 w-4 text-muted-foreground" />{name}</DropdownMenuItem>
                </div>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        {canManage && <Button data-tour="inv-add-product" className="h-11 gap-1.5 px-5" onClick={() => setOpen({ name: 'form', product: null })}><Plus className="h-4 w-4" />{t('Product')}</Button>}
      </div>

      <div className="flex min-h-9 flex-wrap items-center gap-1.5">
        {filters.map(([name, label, count]) => (
          <Choice key={label} className="px-3" chosen={show === name} onClick={() => change({ show: name })}>
            {label} {count !== undefined && <span className="ms-1 opacity-80">{formatAmount(count)}</span>}
          </Choice>
        ))}
        <PageTurner className="ms-auto" page={page} pages={list?.totalPages ?? 1} onPageChange={(next) => change({ page: next })} />
      </div>

      {(error || (list?.how && list.how !== 'all' && list.total > 0)) && (
        <p role={error ? 'alert' : 'status'} className={cn('text-sm', error ? 'text-destructive' : 'text-amber-700 dark:text-amber-400')}>
          {error ? <>{error} <button type="button" className="underline" onClick={() => void load()}>{t('Try again')}</button></>
            : list?.how === 'similar' ? t('Nothing is spelled “{{text}}”', { text: isolated(list.text) }) : t('Not in this strength or form')}
        </p>
      )}

      <div className="flex min-h-0 flex-1 flex-col">
        <div className={cn(GRID, 'h-9 shrink-0 rounded-t-md border bg-muted/60 text-xs font-medium text-muted-foreground')}>
          <span>#</span>
          <button type="button" className="flex h-9 items-center gap-1.5 justify-self-start rounded hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={() => change({ newestFirst: !newestFirst })}>
            {newestFirst ? <ClockArrowDown className="h-4 w-4" /> : <ArrowDownAZ className="h-4 w-4" />}{newestFirst ? t('Product, the newest first') : show === 'soon' && !search ? t('Product, by expiry') : t('Product, by name')}
          </button>
          <span className="pe-5 text-end">{t('Price in SDG')}</span><span>{t('In stock')}</span><span>{t('Expires')}</span>
        </div>
        <div ref={box} className="min-h-0 flex-1 overflow-hidden rounded-b-md border border-t-0">
          {list?.data.slice(0, rows).map((product, i) => (
            <StockRow key={product.id} product={product} number={first + i + 1} click={click} canManage={canManage} canDelete={canDelete}
              chosen={chosen ? chosen.has(product.id) : undefined} onDo={act} onChoose={choose} />
          ))}
          {list?.total === 0 && (
            <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center">
              <p className="font-medium">{list.counts.all > 0 ? t('Nothing here') : list.text ? t('Nothing found for “{{text}}”', { text: isolated(list.text) }) : isEmptyShop ? t('No products yet') : t('Nothing here')}</p>
              {list.counts.all > 0 ? <Button variant="outline" onClick={() => change({ show: null })}>{t('Show all: {{count}}', { count: list.counts.all })}</Button>
                : list.text ? <p className="text-sm text-muted-foreground">{t('Try fewer letters, or the active ingredient.')}</p>
                : category !== null && <Button variant="outline" onClick={() => change({ category: null })}>{t('Show all products')}</Button>}
            </div>
          )}
        </div>
      </div>

      {chosen && (
        <div className="flex min-h-11 items-center gap-3">
          <span className="min-w-0 flex-1 text-sm">
            {chosen.size > 0 ? <b>{t('Chosen: {{count}}', { count: chosen.size })}</b> : t('Click the products to delete. Those still on the shelf have to be taken out first.')}
          </span>
          <Button variant="outline" className="h-11" onClick={() => setChosen(null)}>{t('Cancel')}</Button>
          <Button variant="destructive" className="h-11 px-5" disabled={chosen.size === 0} onClick={() => void remove(chosen)}>{t('Delete {{count}}', { count: chosen.size })}</Button>
        </div>
      )}

      {open?.name === 'form' && <ProductForm open onOpenChange={() => setOpen(null)} product={open.product} onSaved={changed} onUse={canPrice ? (product) => setOpen({ name: 'receive', product }) : undefined} />}
      {open?.name === 'receive' && open.product && <BatchForm product={open.product} onClose={() => setOpen(null)} onSaved={changed} />}
      {open?.name === 'merge' && open.product && <LookAlikesDialog product={open.product} onChange={changed} onClose={() => setOpen(null)} />}
      {open?.name === 'twice' && <LookAlikesDialog onChange={changed} onClose={() => setOpen(null)} />}
      {open?.name === 'categories' && <CategoriesDialog onChange={() => { loadCategories(); void load(); }} onClose={() => setOpen(null)} />}
      {open?.name === 'export' && <ProductExportDialog open onOpenChange={() => setOpen(null)} />}
      {open?.name === 'import' && <ProductImportDialog onClose={() => setOpen(null)} onImported={() => void load()} />}
    </div>
  );
}

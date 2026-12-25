import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { ArrowLeft, Check, Loader2, Search, Undo2 } from 'lucide-react';
import { api } from '@/api';
import { invalidateProducts, loadProducts } from '@/stores/products.store';
import { useNumberSetting } from '@/stores/settings.store';
import { readKept, useKept } from '@/hooks/useKept';
import { useLiveRefresh } from '@/hooks/useLiveRefresh';
import { cn, formatAmount, isolated, unitLabel } from '@/lib/utils';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Combobox } from '@/components/ui/combobox';
import { DataPagination } from '@/components/ui/data-pagination';
import { searchProducts } from '../../../core/common/product-search';
import { asBefore, filled, isChanged, markupOf, refreshed, rowsFrom, toSave, withPack, type Formula, type PriceRow } from './price-rows';

const PAGE_SIZE = 25;
const ALL_CATEGORIES = '__all__';

/** The markup in percent. Typing it sets the price, so what is typed stays until the box is left. */
function Markup({ row, className, onPrice }: { row: PriceRow; className?: string; onPrice: (price: number) => void }) {
  const [typed, setTyped] = useState<string | null>(null);
  const { t } = useTranslation();
  if (row.cost <= 0) return <span className="text-muted-foreground">—</span>;
  return (
    <span className="flex items-center justify-end gap-1">
      <Input type="number" step={0.1} aria-label={t('Markup of {{name}}', { name: row.name })} className={cn('h-8 w-20 text-end tabular-nums', className)}
        value={typed ?? markupOf(row.cost, row.newSell) ?? ''}
        onChange={(e) => {
          setTyped(e.target.value);
          if (e.target.value !== '') onPrice(Math.max(0, Math.round(row.cost * (1 + Number(e.target.value) / 100))));
        }}
        onBlur={() => setTyped(null)} />
      <span className="text-xs text-muted-foreground">%</span>
    </span>
  );
}

/** New prices for many products. Only what is changed here is saved, and it can be taken back. */
export function BulkPriceUpdatePage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const confirm = useConfirm();
  const usualMarkup = useNumberSetting('default_markup_percent');

  const [formula, setFormula] = useState<Formula>({ basis: 'cost', percent: usualMarkup, rounding: 100 });
  const [rows, setRows] = useState<PriceRow[]>([]);
  const kept = useRef(readKept<PriceRow[]>('prices') ?? []);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState<{ count: number; undo: string } | null>(null);

  const [query, setQuery] = useState('');
  const [category, setCategory] = useState(ALL_CATEGORIES);
  const [lowOnly, setLowOnly] = useState(false);
  const [changedOnly, setChangedOnly] = useState(false);
  const [noPrice, setNoPrice] = useState(!!(useLocation().state as { noPrice?: boolean } | null)?.noPrice);
  const [page, setPage] = useState(1);

  const changed = useMemo(() => rows.filter(isChanged), [rows]);
  useKept('prices', loading ? kept.current : changed.length ? changed : null);

  async function load() {
    try {
      const [preview, products] = await Promise.all([
        api.batches.previewBulkPriceUpdate({ mode: 'markup_over_cost', percent: 0, rounding: 1 }), // the cost comes along
        loadProducts(),
      ]);
      const now = rowsFrom(preview, products);
      setRows((old) => refreshed(old.length ? old : kept.current, now));
    } catch (err) {
      if (loading) toast.error((err as Error).message || t('Failed to load products'));
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => { void load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useLiveRefresh(() => void load(), 60, !saving);

  const categories = useMemo(() => [...new Set(rows.map((r) => r.category).filter(Boolean))].sort(), [rows]);
  const { products: shown, how } = useMemo(() => {
    const wanted = rows.filter((r) =>
      (category === ALL_CATEGORIES || r.category === category)
      && (!lowOnly || (markupOf(r.cost, r.sell) ?? usualMarkup) < usualMarkup)
      && (!changedOnly || isChanged(r))
      && (!noPrice || r.sell <= 0));
    return query.trim() ? searchProducts(wanted, query) : { products: wanted, how: 'all' };
  }, [rows, query, category, lowOnly, changedOnly, noPrice, usualMarkup]);
  useEffect(() => { setPage(1); }, [query, category, lowOnly, changedOnly, noPrice]);

  const totalPages = Math.max(1, Math.ceil(shown.length / PAGE_SIZE));
  const first = (Math.min(page, totalPages) - 1) * PAGE_SIZE;
  const unpriced = rows.filter((r) => r.sell <= 0).length;
  const belowCost = changed.filter((r) => r.newSell < r.cost).length;
  const meanwhile = rows.filter((r) => r.meanwhile !== undefined).length;

  function change(id: number, how: (row: PriceRow) => PriceRow) {
    setDone(null);
    setRows((old) => old.map((r) => (r.id === id ? how(r) : r)));
  }

  /** Only what is on the list now: with a category chosen, the others are left alone. */
  function fillIn() {
    if (!(formula.percent >= -90 && formula.percent <= 500)) return void toast.error(t('Percent must be between -90 and 500'));
    const ids = new Set(shown.map((r) => r.id));
    setDone(null);
    setRows((old) => old.map((r) => (ids.has(r.id) ? filled(r, formula) : r)));
  }

  async function save() {
    if (belowCost > 0 && !(await confirm({
      title: t('Sold below the cost: {{count}}', { count: belowCost }),
      description: t('These products would be sold for less than they cost. Save anyway?'),
      confirmLabel: t('Save anyway'), destructive: true,
    }))) return;
    setSaving(true);
    try {
      const { undo_id } = await api.batches.applyManualPriceUpdate(toSave(changed));
      setDone({ count: changed.length, undo: undo_id });
      setRows((old) => old.map((r) => (isChanged(r) ? { ...r, sell: r.newSell, sellChild: r.newSellChild, meanwhile: undefined } : r)));
      setChangedOnly(false);
      invalidateProducts();
    } catch (err) {
      toast.error((err as Error).message || t('Failed to apply price update'));
    }
    await load(); // also shows what somebody else has changed
    setSaving(false);
  }

  async function undo(id: string) {
    setSaving(true);
    try {
      await api.batches.undo(id);
      toast.success(t('Undone. Everything is as before.'));
      invalidateProducts();
      setRows([]);
      kept.current = [];
      setDone(null);
    } catch (err) {
      toast.error((err as Error).message);
    }
    await load();
    setSaving(false);
  }

  const colour = (markup: number | null) => (markup === null ? '' : markup < 0 ? 'text-destructive' : markup < usualMarkup ? 'text-amber-700 dark:text-amber-400' : 'text-success');

  return (
    <div className="flex h-full flex-col gap-3">
      <div className="flex items-center gap-2">
        <Button variant="ghost" size="icon" onClick={() => navigate('/inventory')} title={t('Back to Stock')}><ArrowLeft className="h-5 w-5" /></Button>
        <div>
          <h1 className="text-xl font-bold">{t('Change Prices')}</h1>
          <p className="text-sm text-muted-foreground">{t('Type a new price, or fill in all that are shown at once. Only what you change is saved.')}</p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-52 max-w-sm flex-1">
          <Search className="absolute start-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={query} className="ps-9" autoFocus placeholder={t('Search by name, generic, or barcode...')} onChange={(e) => setQuery(e.target.value)} />
        </div>
        <Combobox value={category} onValueChange={setCategory} options={categories.map((c) => ({ value: c, label: c }))}
          allOption={t('All Categories')} allValue={ALL_CATEGORIES} searchPlaceholder={t('Search categories...')} emptyText={t('No categories found')} className="w-44" />
        {(unpriced > 0 || noPrice) && <label className="flex cursor-pointer select-none items-center gap-2 text-sm"><Switch checked={noPrice} onCheckedChange={setNoPrice} />{t('Without a price: {{count}}', { count: unpriced })}</label>}
        <label className="flex cursor-pointer select-none items-center gap-2 text-sm"><Switch checked={lowOnly} onCheckedChange={setLowOnly} />{t('Low margin only')}</label>
        <label className="flex cursor-pointer select-none items-center gap-2 text-sm"><Switch checked={changedOnly} onCheckedChange={setChangedOnly} />{t('Changed only')}</label>
      </div>

      <div className="flex flex-wrap items-center gap-2 rounded-md border bg-muted/40 px-3 py-2 text-sm">
        <span className="font-medium">{t('New price')}</span>
        <Select value={formula.basis} onValueChange={(basis) => setFormula({ ...formula, basis: basis as Formula['basis'] })}>
          <SelectTrigger className="h-9 w-40"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="cost">{t('the cost, plus')}</SelectItem>
            <SelectItem value="price">{t('the price now, plus')}</SelectItem>
          </SelectContent>
        </Select>
        <Input type="number" step={0.1} aria-label={t('Percent')} className="h-9 w-20" value={formula.percent} onChange={(e) => setFormula({ ...formula, percent: Number(e.target.value) || 0 })} />
        <span>%</span>
        <span className="ms-2">{t('rounded to')}</span>
        <Select value={String(formula.rounding)} onValueChange={(v) => setFormula({ ...formula, rounding: Number(v) })}>
          <SelectTrigger className="h-9 w-20"><SelectValue /></SelectTrigger>
          <SelectContent>{[1, 50, 100, 500].map((n) => <SelectItem key={n} value={String(n)}>{n}</SelectItem>)}</SelectContent>
        </Select>
        <Button variant="outline" className="ms-auto h-9" onClick={fillIn} disabled={loading || shown.length === 0}>{t('Fill in for all that are shown ({{count}})', { count: shown.length })}</Button>
      </div>

      {how !== 'all' && shown.length > 0 && (
        <p className="rounded-md bg-amber-500/10 px-3 py-2 text-sm"><b>{t('Nothing is spelled “{{text}}”', { text: isolated(query.trim()) })}</b> {t('These sound or look like it.')}</p>
      )}

      {meanwhile > 0 && (
        <p className="flex flex-wrap items-center gap-2 rounded-md bg-amber-500/10 px-3 py-2 text-sm">
          {t('Changed by somebody else while you were typing: {{count}}. Look at these again before you save.', { count: meanwhile })}
          {!changedOnly && <Button size="sm" variant="outline" className="h-8" onClick={() => { setChangedOnly(true); setQuery(''); setCategory(ALL_CATEGORIES); setLowOnly(false); setNoPrice(false); }}>{t('Show')}</Button>}
        </p>
      )}

      <div className="min-h-0 flex-1 overflow-auto rounded-md border bg-card">
        {loading ? <div className="flex h-48 items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
          : shown.length === 0 ? <p className="flex h-32 items-center justify-center text-sm text-muted-foreground">{changedOnly ? t('Nothing changed yet. Type a new price.') : noPrice && unpriced === 0 ? t('Everything on the shelf has a price.') : t('No products match the current filters')}</p> : (
            <Table>
              <TableHeader className="sticky top-0 z-10 bg-card">
                <TableRow>
                  <TableHead className="w-10">#</TableHead>
                  <TableHead>{t('Product')}</TableHead>
                  <TableHead className="text-end">{t('Cost')}</TableHead>
                  <TableHead className="text-end">{t('Price now')}</TableHead>
                  <TableHead className="text-end">{t('New price')}</TableHead>
                  <TableHead className="text-end">{t('Small unit')}</TableHead>
                  <TableHead className="text-end">{t('Markup')}</TableHead>
                  <TableHead className="w-10" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {shown.slice(first, first + PAGE_SIZE).map((r, i) => {
                  const isNew = isChanged(r);
                  const markup = markupOf(r.cost, r.newSell);
                  return (
                    <TableRow key={r.id} className={cn(isNew && 'bg-primary/5')}>
                      <TableCell className="tabular-nums text-muted-foreground">{first + i + 1}</TableCell>
                      <TableCell>
                        <bdi className="font-medium">{r.name}</bdi>
                        {r.cf > 1 && <span className="ms-2 text-xs text-muted-foreground"><bdi>{`1 ${unitLabel(r.parentUnit)} = ${r.cf} ${unitLabel(r.childUnit)}`}</bdi></span>}
                      </TableCell>
                      <TableCell className="text-end tabular-nums text-muted-foreground">{formatAmount(r.cost)}</TableCell>
                      <TableCell className={cn('text-end tabular-nums', isNew && 'text-muted-foreground line-through')}>
                        {formatAmount(r.sell)}
                        {r.meanwhile !== undefined && <span className="ms-2 inline-block rounded bg-amber-500/20 px-1.5 text-xs text-foreground no-underline">{t('changed meanwhile')}</span>}
                      </TableCell>
                      <TableCell>
                        <Input type="number" min={0} aria-label={t('New price of {{name}}', { name: r.name })}
                          className={cn('ms-auto h-8 w-28 text-end tabular-nums', isNew && 'font-semibold', r.newSell > 0 && r.newSell < r.cost && 'border-destructive')}
                          value={r.newSell || ''} onChange={(e) => change(r.id, (row) => withPack(row, Math.max(0, Math.round(Number(e.target.value) || 0))))}
                          onBlur={() => { if (r.newSell <= 0) change(r.id, asBefore); }} />
                      </TableCell>
                      <TableCell className="text-end">
                        {r.cf > 1 ? (
                          <Input type="number" min={0} aria-label={t('New price of {{name}}', { name: `${r.name}, ${unitLabel(r.childUnit)}` })} className="ms-auto h-8 w-24 text-end tabular-nums"
                            value={r.newSellChild || ''} onChange={(e) => change(r.id, (row) => ({ ...row, newSellChild: Math.max(0, Math.round(Number(e.target.value) || 0)) }))} />
                        ) : <span className="text-muted-foreground">—</span>}
                      </TableCell>
                      <TableCell className="text-end"><Markup row={r} className={colour(markup)} onPrice={(price) => change(r.id, (row) => withPack(row, price))} /></TableCell>
                      <TableCell>{isNew && <Button variant="ghost" size="icon" className="h-8 w-8" title={t('Put the old price back')} onClick={() => change(r.id, asBefore)}><Undo2 className="h-4 w-4" /></Button>}</TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
      </div>

      {totalPages > 1 && <DataPagination page={page} totalPages={totalPages} total={shown.length} pageSize={PAGE_SIZE} onPageChange={setPage} />}

      <div className="flex flex-wrap items-center gap-3 border-t pt-3 text-sm" aria-live="polite">
        {done && changed.length === 0 ? (
          <>
            <span className="flex items-center gap-1.5 font-semibold text-success"><Check className="h-4 w-4" />{t('Prices saved: {{count}}', { count: done.count })}</span>
            <Button variant="outline" disabled={saving} onClick={() => void undo(done.undo)}>{t('Undo')}</Button>
          </>
        ) : (
          <span className="text-muted-foreground">
            {changed.length === 0 ? t('Nothing changed yet. Type a new price.') : t('Changed: {{count}} of {{total}}. The others are not touched.', { count: changed.length, total: rows.length })}
            {belowCost > 0 && <b className="ms-2 text-destructive">{t('Below the cost: {{count}}', { count: belowCost })}</b>}
          </span>
        )}
        {changed.length > 0 && <Button variant="ghost" disabled={saving} onClick={() => setRows((old) => old.map(asBefore))}>{t('Put all old prices back')}</Button>}
        <Button className="ms-auto min-w-40" disabled={changed.length === 0 || saving} onClick={() => void save()}>
          {saving && <Loader2 className="me-1.5 h-4 w-4 animate-spin" />}{changed.length ? t('Save prices ({{count}})', { count: changed.length }) : t('Save')}
        </Button>
      </div>
    </div>
  );
}

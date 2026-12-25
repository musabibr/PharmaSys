import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Search } from 'lucide-react';
import { api } from '@/api';
import type { CountableProduct } from '@/api/types';
import { Button } from '@/components/ui/button';
import { Combobox } from '@/components/ui/combobox';
import { PageTurner } from '@/components/ui/data-pagination';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { cn, formatDate, pageOf } from '@/lib/utils';
import { todayLocalISO } from '../../../../core/common/dates';
import { searchProducts } from '../../../../core/common/product-search';
import { matches, productsInScope, type Scope } from './count';
import { quantityText } from './quantities';

const ROWS = 8;
const DAYS = [30, 60, 90, 180];

/** Choose what to count and start: everything, a part of it, or an empty list that fills while the shelves are walked. */
export function NewCountDialog({ onStarted, onClose }: { onStarted: (id: number) => void; onClose: () => void }) {
  const { t } = useTranslation();
  const [products, setProducts] = useState<CountableProduct[] | null>(null);
  const [error, setError] = useState('');
  const [scope, setScope] = useState<Scope>('stock');
  const [category, setCategory] = useState('');
  const [days, setDays] = useState(30);
  const [chosen, setChosen] = useState<ReadonlySet<number>>(new Set());
  const [typedName, setTypedName] = useState<string | null>(null);
  const [notes, setNotes] = useState('');
  const [starting, setStarting] = useState(false);

  useEffect(() => { api.cycleCounts.getProducts().then(setProducts, (err: Error) => setError(err.message)); }, []);

  const categories = useMemo(
    () => [...new Set((products ?? []).flatMap((p) => p.category_name ?? []))].sort((a, b) => a.localeCompare(b)),
    [products]
  );
  const taken = useMemo(() => (products ?? []).filter((p) => p.open_count_id).length, [products]);
  const today = todayLocalISO();
  const sizes = useMemo(() => {
    const size = (kind: Scope) => productsInScope(products ?? [], { scope: kind, category, days, chosen }, today).length;
    return { stock: size('stock'), category: size('category'), stale: size('stale'), chosen: chosen.size, empty: 0 };
  }, [products, category, days, chosen, today]);

  // With slashes: Arabic text before a date with hyphens turns it around.
  const name = typedName ?? `${scope === 'category' && category ? category : t('Stock Count')} ${formatDate(today).replace(/-/g, '/')}`;
  const ready = !!products && !!name.trim() && (scope === 'empty' || sizes[scope] > 0);

  const handleStart = async () => {
    setStarting(true);
    try {
      const product_ids = productsInScope(products!, { scope, category, days, chosen }, today);
      const { id } = await api.cycleCounts.create({ name: name.trim(), notes: notes.trim() || undefined, product_ids });
      onStarted(id);
    } catch (err) {
      toast.error((err as Error).message);
      setStarting(false);
    }
  };

  const option = (value: Scope, label: string, hint?: string, control?: React.ReactNode) => (
    <div className={cn('flex min-h-11 items-center gap-3 rounded-md border px-3 py-2 transition-colors', scope === value ? 'border-primary bg-primary/5' : 'border-muted hover:border-muted-foreground/40')}>
      <label className="flex flex-1 cursor-pointer items-center gap-3">
        <input type="radio" name="count-scope" checked={scope === value} onChange={() => setScope(value)} className="accent-primary" />
        <span className="text-sm font-medium">{label}{hint && <span className="block text-xs font-normal text-muted-foreground">{hint}</span>}</span>
      </label>
      {control}
      {value !== 'empty' && <span className="w-24 text-end text-xs text-muted-foreground">{products && (value !== 'category' || category) ? t('Products: {{n}}', { n: sizes[value] }) : ''}</span>}
    </div>
  );

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !starting) onClose(); }}>
      <DialogContent className="flex max-h-[90vh] max-w-2xl flex-col">
        <DialogHeader>
          <DialogTitle>{t('New Stock Count')}</DialogTitle>
          <DialogDescription>{t('You can keep selling while you count, and add more products at any time.')}</DialogDescription>
        </DialogHeader>
        <div className="-mx-1 min-h-0 flex-1 space-y-4 overflow-y-auto px-1">
          {error && <p className="text-sm text-destructive">{error}</p>}
          {taken > 0 && (
            <p className="rounded-md border border-warning/40 bg-warning/10 p-3 text-sm">
              {t('Products in another open count: {{n}}. They are left out here: finish or cancel that count first.', { n: taken })}
            </p>
          )}
          <fieldset className="space-y-2">
            <legend className="mb-2 text-sm font-medium">{t('What do you want to count?')}</legend>
            {option('stock', t('Everything in stock'))}
            {option('category', t('One category'), undefined, (
              <Combobox
                value={category}
                onValueChange={(value) => { setCategory(value); setScope('category'); }}
                options={categories.map((c) => ({ value: c, label: c }))}
                placeholder={t('Select category')} searchPlaceholder={t('Search categories...')} emptyText={t('No categories found')}
                className="w-52"
              />
            ))}
            {option('stale', t('What was not counted for a while'), undefined, (
              <Select value={String(days)} onValueChange={(value) => { setDays(Number(value)); setScope('stale'); }}>
                <SelectTrigger className="w-52"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {DAYS.map((n) => <SelectItem key={n} value={String(n)}>{t('More than {{n}} days', { n })}</SelectItem>)}
                </SelectContent>
              </Select>
            ))}
            {option('chosen', t('Products I choose'))}
            {scope === 'chosen' && products && <ProductPicker products={products} chosen={chosen} onChange={setChosen} />}
            {option('empty', t('Start with an empty list'), t('Each product joins the count when you scan it or type its name.'))}
          </fieldset>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="count-name">{t('Name')}</Label>
              <Input id="count-name" maxLength={200} value={name} onChange={(e) => setTypedName(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="count-notes">{t('Notes (optional)')}</Label>
              <Input id="count-notes" maxLength={500} value={notes} onChange={(e) => setNotes(e.target.value)} />
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={starting}>{t('Cancel')}</Button>
          <Button onClick={handleStart} disabled={!ready || starting}>{t('Start count')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ProductPicker({ products, chosen, onChange }: {
  products: CountableProduct[]; chosen: ReadonlySet<number>; onChange: (chosen: ReadonlySet<number>) => void;
}) {
  const { t } = useTranslation();
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const listed = useMemo(() => {
    if (!search.trim()) return products;
    const exact = products.filter((p) => matches(search.trim(), p.name, p.generic_name, p.barcode, p.other_names, p.category_name));
    return exact.length > 0 ? exact : searchProducts(products, search).products;
  }, [products, search]);
  const { rows, page: current, pages } = pageOf(listed, page, ROWS);
  const free = listed.filter((p) => !p.open_count_id);
  const allListed = free.length > 0 && free.every((p) => chosen.has(p.id));

  const set = (ids: number[], on: boolean) => {
    const next = new Set(chosen);
    for (const id of ids) if (on) next.add(id); else next.delete(id);
    onChange(next);
  };

  return (
    <div className="space-y-2 rounded-md border p-3">
      <div className="relative">
        <Search className="pointer-events-none absolute start-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input className="ps-8" placeholder={t('Search by name, category or barcode...')} value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
      </div>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="w-10">
              <input type="checkbox" className="accent-primary" title={t('Select all')} aria-label={t('Select all')}
                checked={allListed} disabled={free.length === 0} onChange={(e) => set(free.map((p) => p.id), e.target.checked)} />
            </TableHead>
            <TableHead>{t('Product')}</TableHead>
            <TableHead>{t('Category')}</TableHead>
            <TableHead className="text-end">{t('In stock')}</TableHead>
            <TableHead className="text-end">{t('Last counted')}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((p) => (
            <TableRow key={p.id} className={p.open_count_id ? 'opacity-60' : 'cursor-pointer'} onClick={p.open_count_id ? undefined : () => set([p.id], !chosen.has(p.id))}>
              <TableCell className="w-10">
                <input type="checkbox" className="accent-primary" aria-label={p.name} disabled={!!p.open_count_id} checked={chosen.has(p.id)} onChange={(e) => set([p.id], e.target.checked)} onClick={(e) => e.stopPropagation()} />
              </TableCell>
              <TableCell className="font-medium">{p.name}</TableCell>
              <TableCell className="text-xs text-muted-foreground">{p.category_name}</TableCell>
              <TableCell className="whitespace-nowrap text-end text-xs text-muted-foreground">{quantityText(p.on_hand, p)}</TableCell>
              <TableCell className="whitespace-nowrap text-end text-xs text-muted-foreground">
                {p.open_count_id ? t('Being counted') : p.last_counted_at ? formatDate(p.last_counted_at.slice(0, 10)) : t('Never')}
              </TableCell>
            </TableRow>
          ))}
          {rows.length === 0 && <TableRow><TableCell colSpan={5} className="py-6 text-center text-muted-foreground">{t('No products match your search')}</TableCell></TableRow>}
        </TableBody>
      </Table>
      <div className="flex justify-end"><PageTurner page={current} pages={pages} onPageChange={setPage} /></div>
    </div>
  );
}

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Search, X } from 'lucide-react';
import { api } from '@/api';
import type { Category, Product, ProductPage } from '@/api/types';
import { usePermission } from '@/hooks/usePermission';
import { useStable } from '@/hooks/useStable';
import { isolated } from '@/lib/utils';
import { takenBase, useCartStore } from '@/stores/cart.store';
import { PRODUCTS_CHANGED, STOCK_CHANGED } from '@/stores/products.store';
import { Button } from '@/components/ui/button';
import { Combobox } from '@/components/ui/combobox';
import { Input } from '@/components/ui/input';
import { ProductRow } from './ProductRow';
import { SoldOutRow } from './SoldOutRow';
import type { Unit } from './selling';
import { useNeeded } from './useNeeded';
import type { TillNotice } from './useTill';

const TYPING_MS = 150;
const ALL = '__all__';
const MOST_SHOWN = 40;
/** The server gives so many at once: all that is shown of a category at first, and more with each click. */
const PAGE = 100;
/** For so many sold-out products it is shown what can be sold instead. */
const SOLD_OUT_HELPED = 3;
const INSTEAD_SHOWN = 3;
/** A number of this length is a barcode, also from a scanner as slow as a person. */
const isBarcode = (text: string) => /^\d{6,}$/.test(text);

interface ShelfProps {
  query: string;
  onQuery: (query: string) => void;
  search: React.RefObject<HTMLInputElement>;
  onAdd: (product: Product, unit?: Unit) => void;
  onScan: (code: string) => void;
  onFound: (product: Product, units: number, expiry?: string) => Promise<void>;
  /** Enter without anything typed: the customer has everything. */
  onPay: () => void;
  onTell: (notice: TillNotice) => void;
}

interface Found extends ProductPage {
  text: string;
  /** What can be sold instead of the products that are sold out. */
  instead: ReadonlyMap<number, Product[]>;
}

const inStock = (product: Product) => (product.total_stock_base ?? 0) > 0;

/** Products to sell: what was typed, or else what is sold most. */
export function Shelf({ query, onQuery, search, onAdd, onScan, onFound, onPay, onTell }: ShelfProps) {
  const { t } = useTranslation();
  const items = useCartStore((s) => s.items);
  const mayFind = usePermission('pos.found');
  const { needed, toggle } = useNeeded(onTell);

  const [categories, setCategories] = useState<Category[]>([]);
  const [category, setCategory] = useState(ALL);
  const [found, setFound] = useState<Found | null>(null);
  const [error, setError] = useState('');
  /** So many pages were asked for with "Show more". */
  const [pages, setPages] = useState(0);
  /** The row that was chosen with the arrow keys. */
  const [chosen, setChosen] = useState<number | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const text = query.trim();

  useEffect(() => { api.categories.getAll().then(setCategories).catch(() => { /* the choice stays empty */ }); }, []);

  const load = useCallback(async (typed: string, chosenCategory: string, morePages: number): Promise<Found> => {
    const ask = (page: number) => api.products.getList({
      ...(typed ? { search: typed } : { sort_by: 'sold' }), page, limit: morePages > 0 || chosenCategory !== ALL ? PAGE : MOST_SHOWN,
      category_id: chosenCategory === ALL ? undefined : Number(chosenCategory),
    });
    const page = await ask(1);
    for (let next = 2; next <= morePages + 1 && page.data.length < page.total; next++) page.data = [...page.data, ...(await ask(next)).data];
    const shown = new Set(page.data.filter(inStock).map((product) => product.id));
    const missing = typed ? page.data.filter((product) => !inStock(product)).slice(0, SOLD_OUT_HELPED) : [];
    const instead = await Promise.all(missing.map(async (product): Promise<[number, Product[]]> => {
      const others = await api.products.getReplacements(product.id).catch(() => []);
      return [product.id, others.filter((other) => !shown.has(other.id)).slice(0, INSTEAD_SHOWN)];
    }));
    return { ...page, text: typed, instead: new Map(instead) };
  }, []);

  const latest = useRef(0);
  const show = useStable(async () => {
    const request = ++latest.current;
    try {
      const result = await load(text, category, pages);
      if (request !== latest.current) return;
      setFound(result);
      setError('');
    } catch (err) {
      if (request === latest.current) setError((err as Error).message);
    }
  });
  useEffect(() => {
    setChosen(null);
    const timer = setTimeout(() => void show(), text ? TYPING_MS : 0);
    return () => clearTimeout(timer);
  }, [text, category, show]);
  useEffect(() => { setPages(0); }, [text, category]);
  useEffect(() => { if (pages > 0) void show(); }, [pages, show]);
  // Sold, received or changed, here or on another computer.
  useEffect(() => {
    const refresh = () => void show();
    const events = [PRODUCTS_CHANGED, STOCK_CHANGED];
    events.forEach((event) => window.addEventListener(event, refresh));
    return () => events.forEach((event) => window.removeEventListener(event, refresh));
  }, [show]);

  // What is sold most is there to be clicked. What is missing is seen by whoever looks for it.
  const rows = found?.text ? found.data : (found?.data ?? []).filter(inStock);
  const isFresh = found?.text === text;
  /** Only a name that was typed right is added without a look at it. */
  const isSure = (result: Found) => result.data.length === 1 || result.how === 'all' || !result.how;
  const first = isFresh && text && found && rows.length > 0 && isSure(found) ? 0 : null;
  const marked = chosen ?? first;

  async function enter() {
    if (!text) { onPay(); return; }
    if (isBarcode(text)) { onScan(text); onQuery(''); return; }
    // Somebody who types fast is ahead of the list on the screen.
    try {
      const result = isFresh && found ? found : await load(text, category, pages);
      const row = chosen ?? (isSure(result) ? 0 : null);
      if (row !== null && result.data[row]) onAdd(result.data[row]);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'Enter') { e.preventDefault(); void enter(); }
    if (e.key === 'Escape' && query) { e.preventDefault(); onQuery(''); }
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && rows.length > 0) {
      e.preventDefault();
      const next = Math.min(rows.length - 1, Math.max(0, (marked ?? -1) + (e.key === 'ArrowDown' ? 1 : -1)));
      setChosen(next);
      list.current?.querySelector(`[data-row="${rows[next].id}"]`)?.scrollIntoView({ block: 'nearest' });
    }
  }

  const row = (product: Product, isChosen = false) => <ProductRow key={product.id} product={product} taken={takenBase(items, product.id)} isChosen={isChosen} onAdd={onAdd} />;
  const quoted = { text: isolated(found?.text ?? '') };

  return (
    <div className="flex h-full min-w-0 flex-col gap-2">
      <div className="flex items-center gap-2">
        <div data-tour="pos-search" className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            ref={search} autoFocus autoComplete="off" spellCheck={false} value={query} onChange={(e) => onQuery(e.target.value)} onKeyDown={onKeyDown}
            placeholder={t('Scan, or type any part of the name')} aria-label={t('Scan, or type any part of the name')} className="h-11 pe-10 ps-9 text-base"
          />
          {query && (
            <button type="button" aria-label={t('Clear')} onClick={() => { onQuery(''); search.current?.focus(); }} className="absolute end-1 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50">
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
        <Combobox
          value={category} onValueChange={(value) => { setCategory(value); search.current?.focus(); }}
          options={categories.map((c) => ({ value: String(c.id), label: c.name }))} allOption={t('All Categories')} allValue={ALL}
          placeholder={t('All Categories')} searchPlaceholder={t('Search categories...')} emptyText={t('No categories found')} className="h-11 w-44 shrink-0"
        />
      </div>

      {error ? (
        <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">{error} <button type="button" className="underline" onClick={() => void show()}>{t('Try again')}</button></p>
      ) : found && (
        <p className="flex min-h-6 flex-wrap items-baseline gap-x-2 px-1 text-xs text-muted-foreground" aria-live="polite">
          {!found.text ? <b className="text-sm text-foreground">{t('Sold most')}</b>
            : rows.length === 0 ? <><b className="text-sm text-destructive">{t('Nothing found for “{{text}}”', quoted)}</b>{t('Try fewer letters, or the active ingredient.')}</>
            : found.how === 'similar' ? <><b className="text-sm text-amber-700 dark:text-amber-400">{t('Nothing is spelled “{{text}}”', quoted)}</b>{t('These sound or look like it. Click the right one.')}</>
            : found.how === 'other' ? <><b className="text-sm text-amber-700 dark:text-amber-400">{t('Not in this strength or form')}</b>{t('This is what the shop has.')}</>
            : <><b className="text-sm text-foreground">{found.total > rows.length ? t('{{count}} and more', { count: rows.length }) : t('{{count}} found', { count: rows.length })}</b>{first !== null && inStock(rows[0]) && t('Enter puts the first one into the cart')}</>}
        </p>
      )}

      <div ref={list} data-tour="pos-grid" className="grid min-h-0 flex-1 grid-flow-row-dense content-start gap-1.5 overflow-y-auto pb-2 pe-1 [grid-template-columns:repeat(auto-fill,minmax(min(100%,22rem),1fr))]">
        {rows.map((product, index) => (inStock(product) ? row(product, index === marked) : (
          <SoldOutRow key={product.id} product={product} isNeeded={needed.has(product.id)} onNeed={toggle} onFound={mayFind ? onFound : undefined}>
            {found?.instead.get(product.id)?.length ? found.instead.get(product.id)!.map((other) => row(other)) : null}
          </SoldOutRow>
        )))}
        {found && isFresh && found.data.length < found.total && (
          <Button type="button" variant="outline" className="col-span-full h-11" onClick={() => setPages(pages + 1)}>{t('Show more products')}</Button>
        )}
      </div>
    </div>
  );
}

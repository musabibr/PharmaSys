import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Search, X } from 'lucide-react';
import { api } from '@/api';
import type { Batch, StockOverviewRow } from '@/api/types';
import { useLiveRefresh } from '@/hooks/useLiveRefresh';
import { useAnyPermission, usePermission } from '@/hooks/usePermission';
import { expiryTone, lasts, soonDays, TONE_CLASS } from '@/lib/expiry-words';
import { cn, formatQuantity } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { isNoExpiry } from '../../../../core/common/expiry';
import { BySupplier } from './BySupplier';
import { ExpiryList } from './ExpiryList';
import { ProductBatches } from './ProductBatches';
import { findProducts, opensOn, productsByChip, type Chip } from './shelf';
import { useBatchSaved } from './useBatchSaved';

const SHOWN = 100;
const REFRESH_SECONDS = 30;

interface Loaded { rows: StockOverviewRow[]; expired: Batch[]; soon: Batch[]; low: ReadonlySet<number> }

/** Every product with its batches, and what has expired or soon will: search or scan once, everything else is a button. */
export function BatchesTab({ startWith }: { startWith?: string }) {
  const { t, i18n } = useTranslation();
  const canViewBatches = usePermission('inventory.batches.view');
  const [data, setData] = useState<Loaded>();
  const [error, setError] = useState('');
  const canSeeSuppliers = useAnyPermission(['purchases.view', 'purchases.manage']);
  const [isBySupplier, setBySupplier] = useState(false);
  const [chip, setChip] = useState<Chip>(startWith === 'soon' ? 'soon' : startWith === 'expired' || !canViewBatches ? 'expired' : 'all');
  const [search, setSearch] = useState('');
  const [shown, setShown] = useState(SHOWN);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [batches, setBatches] = useState<Batch[]>();
  const [showCosts, setShowCosts] = useState(false);
  const searchField = useRef<HTMLInputElement>(null);
  const lastAsked = useRef(0);

  const load = useCallback(async () => {
    try {
      const [rows, expired, soon, low] = await Promise.all([
        canViewBatches ? api.batches.getOverview() : [], api.batches.getExpired(), api.batches.getExpiring(soonDays()),
        canViewBatches ? api.orderList.getLow() : [],
      ]);
      setData({ rows, expired, soon, low: new Set(low.map((p) => p.product_id)) });
      setError('');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [canViewBatches]);
  const loadBatches = useCallback(async (productId: number | null) => {
    const asked = ++lastAsked.current;
    if (productId === null) return;
    try {
      const list = await api.batches.getByProduct(productId);
      if (asked === lastAsked.current) setBatches(list);
    } catch (err: unknown) {
      if (asked === lastAsked.current) setError(err instanceof Error ? err.message : String(err));
    }
  }, []);
  const inWords = (iso: string) => { const { text, values } = lasts(iso, i18n.language); return t(text, values); };
  const reload = () => { load(); loadBatches(selectedId); };

  useEffect(() => { load(); }, [load]);
  useEffect(() => { setBatches(undefined); loadBatches(selectedId); }, [selectedId, loadBatches]);
  useLiveRefresh(reload, REFRESH_SECONDS, true);
  const saved = useBatchSaved(reload);

  const byChip = useMemo(() => productsByChip(data?.rows ?? [], data?.expired ?? [], data?.soon ?? [], data?.low ?? new Set()), [data]);
  const found = useMemo(() => findProducts(byChip[chip], search), [byChip, chip, search]);
  const selected = data?.rows.find((p) => p.id === selectedId);

  function choose(next: Chip) {
    setBySupplier(false);
    setChip(next);
    setSelectedId(null);
    setShown(SHOWN);
  }
  /** Enter, or the scanner. What is hidden by a chip is found as well. */
  function open(typed: string) {
    const product = opensOn(found, typed) ?? opensOn(findProducts(byChip.all, typed), typed);
    if (!product) return;
    if (!found.includes(product)) setChip('all');
    setSelectedId(product.id);
  }

  const chips: Array<[Chip, string, number]> = [
    ...(canViewBatches ? [['all', t('All'), byChip.all.length] as [Chip, string, number]] : []),
    ['expired', t('Expired'), data?.expired.length ?? 0],
    ['soon', t('Within {{count}} days', { count: soonDays() }), data?.soon.length ?? 0],
    ...(canViewBatches ? [['low', t('Running low'), byChip.low.length], ['out', t('Shelf empty'), byChip.out.length]] as Array<[Chip, string, number]> : []),
  ];
  const isChosen = (name: Chip) => !isBySupplier && chip === name;
  const chipRow = (
    <div className="flex flex-wrap gap-1.5">
      {chips.map(([name, label, number]) => (
        <Button key={name} size="sm" variant={isChosen(name) ? 'default' : 'outline'} aria-pressed={isChosen(name)}
          className={cn('h-8 rounded-full px-3', name === 'expired' && number > 0 && !isChosen(name) && 'border-destructive/50 text-destructive')} onClick={() => choose(name)}>
          {label}<span className="ms-1.5 tabular-nums opacity-80">{number}</span>
        </Button>
      ))}
      {canSeeSuppliers && <Button size="sm" variant={isBySupplier ? 'default' : 'outline'} aria-pressed={isBySupplier} className="h-8 rounded-full px-3" onClick={() => setBySupplier(true)}>{t('Expires soon, by supplier')}</Button>}
    </div>
  );

  if (!data) {
    return error
      ? <div className="space-y-3 py-12 text-center text-sm text-muted-foreground"><p>{error}</p><Button variant="outline" onClick={reload}>{t('Try again')}</Button></div>
      : <div className="space-y-3 pt-3"><Skeleton className="h-10 w-full" /><Skeleton className="h-64 w-full" /></div>;
  }

  const expiryList = (chip === 'expired' || chip === 'soon') && (
    <ExpiryList key={chip} expired={chip === 'expired'} batches={chip === 'expired' ? data.expired : data.soon} onOpen={canViewBatches ? setSelectedId : undefined} onSaved={saved} />
  );
  const searchBox = (
    <div className="relative">
      <Search className="pointer-events-none absolute start-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
      <Input ref={searchField} autoFocus className="pe-9 ps-8" placeholder={isBySupplier ? t('Supplier or product') : t('Name, barcode or batch number')} aria-label={t('Search')} value={search}
        onChange={(e) => { setSearch(e.target.value); setShown(SHOWN); }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && search.trim() && !isBySupplier) { e.currentTarget.select(); open(search); }
          if (e.key === 'Escape' && search) { e.stopPropagation(); setSearch(''); }
        }} />
      {search && (
        <button type="button" className="absolute end-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
          aria-label={t('Clear')} onClick={() => { setSearch(''); searchField.current?.focus(); }}><X className="h-4 w-4" /></button>
      )}
    </div>
  );
  if (isBySupplier) {
    return <BySupplier search={search} onSaved={saved} onOpen={canViewBatches ? (id) => { choose('all'); setSearch(''); setSelectedId(id); } : undefined}>{searchBox}{chipRow}</BySupplier>;
  }
  if (!canViewBatches) return <div className="flex h-full flex-col gap-3 pt-3">{chipRow}<div className="min-h-0 flex-1">{expiryList}</div></div>;

  return (
    <div className="flex h-full min-h-0 gap-4 pt-3">
      <div className="flex w-[19rem] shrink-0 flex-col gap-2.5">
        {searchBox}
        {chipRow}
        <ul className="min-h-0 flex-1 space-y-0.5 overflow-auto">
          {found.slice(0, shown).map((p) => (
            <li key={p.id}>
              <button type="button" aria-pressed={p.id === selectedId} onClick={() => setSelectedId(p.id)}
                className={cn('w-full rounded-md px-2.5 py-1.5 text-start text-sm hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', p.id === selectedId && 'bg-primary/10 hover:bg-primary/10')}>
                <span className="block truncate font-medium"><bdi>{p.name}</bdi></span>
                <span className="flex justify-between gap-2 text-xs text-muted-foreground">
                  <span>{p.on_shelf > 0 ? formatQuantity(p.on_shelf, p.parent_unit, p.child_unit, p.conversion_factor) : t('Sold out')}</span>
                  {p.next_expiry && !isNoExpiry(p.next_expiry) && <span className={TONE_CLASS[expiryTone(p.next_expiry)]}>{inWords(p.next_expiry)}</span>}
                </span>
              </button>
            </li>
          ))}
          {found.length > shown && <li><Button variant="ghost" size="sm" className="w-full" onClick={() => setShown(shown + SHOWN)}>{t('… and {{n}} more', { n: found.length - shown })}</Button></li>}
          {found.length === 0 && <li className="px-2.5 py-6 text-center text-sm text-muted-foreground">{search ? t('Nothing found. Try part of the name, or scan the pack.') : t('Nothing here')}</li>}
        </ul>
      </div>

      <div className="min-w-0 flex-1 overflow-auto pb-4 pe-1">
        {selected
          ? <ProductBatches key={selected.id} product={selected} batches={batches} search={search} showCosts={showCosts} onShowCosts={setShowCosts} onSaved={saved} />
          : expiryList || <p className="py-16 text-center text-sm text-muted-foreground">{t('Scan a pack, or choose a product on the list.')}</p>}
      </div>
    </div>
  );
}

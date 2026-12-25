import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { ClipboardCheck, History, PackageCheck, Send, X } from 'lucide-react';
import { api } from '@/api';
import type { ArrivedItem, LowProduct, NeededItem, NeededUnit, PaginatedResult, Product } from '@/api/types';
import { useLiveRefresh } from '@/hooks/useLiveRefresh';
import { useAnyPermission, usePermission } from '@/hooks/usePermission';
import { useRowsThatFit } from '@/hooks/useRowsThatFit';
import { useStable } from '@/hooks/useStable';
import { useStartIn } from '@/hooks/useStartIn';
import { cn, formatQuantity, isolated, pageOf, UNIT_NAMES, unitLabel } from '@/lib/utils';
import { dayText } from '@/lib/when';
import { paceText } from '@/lib/pace';
import { useAuthStore } from '@/stores/auth.store';
import { loadProducts } from '@/stores/products.store';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { PageTurner } from '@/components/ui/data-pagination';
import { Input } from '@/components/ui/input';
import { productFinder } from '../../../core/common/purchase-match';
import { EarlierOrders } from './EarlierOrders';
import { Notice, UnitChoice, type NoticeText } from './Notice';
import { ProductSearch } from './ProductSearch';
import { SendListDialog } from './SendListDialog';

const ROW = 46;
/** What others write shows up at once; this is in case that got lost. */
const REFRESH_SECONDS = 30;
/** As many as the server takes at once. */
const AT_ONCE = 500;
const GRID = 'grid items-center gap-3 px-3';
const COLUMNS = { needed: 'grid-cols-[2rem_minmax(0,1fr)_13rem_14rem_10rem_2.25rem]', arrived: 'grid-cols-[2rem_minmax(0,1fr)_12rem_13rem_16rem]' };

interface OrderListTabProps {
  /** Goods arrived: opens the invoice. Without it nobody here may enter one. */
  onArrived?: () => void;
  onOpenInvoice: (purchaseId: number) => void;
  /** What happened before this screen opened, such as an invoice that was saved. */
  news?: string | null;
}

const messageOf = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** One list for the whole shop of what is needed. Who brings it is said when it arrives. */
export function OrderListTab({ onArrived, onOpenInvoice, news }: OrderListTabProps) {
  const { t } = useTranslation();
  const canManage = usePermission('purchases.manage');
  const canSeeWhy = useAnyPermission(['inventory.reorder', 'inventory.low_stock']);
  const navigate = useNavigate();
  const me = useAuthStore((s) => s.currentUser?.id);
  const [items, setItems] = useState<NeededItem[] | null>(null);
  const [low, setLow] = useState<LowProduct[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [arrived, setArrived] = useState<PaginatedResult<ArrivedItem> | null>(null);
  const [tab, setTab] = useState<'needed' | 'arrived'>('needed');
  const [page, setPage] = useState(1);
  const [arrivedPage, setArrivedPage] = useState(1);
  const [notice, setNotice] = useState<NoticeText | null>(news ? { text: news } : null);
  const [flash, setFlash] = useState<number | null>(null);
  const [isSending, setSending] = useState(false);
  const [showsEarlier, setShowsEarlier] = useState(false);
  const [box, rows] = useRowsThatFit(ROW);
  const search = useRef<HTMLInputElement>(null);
  useStartIn(() => search.current);
  /** The line whose quantity is typed next. */
  const next = useRef<number | null>(null);

  const load = useCallback(async () => {
    try {
      const [list, running] = await Promise.all([api.orderList.getAll(), api.orderList.getLow()]);
      setItems(list);
      setLow(running);
    } catch (err) {
      setItems((before) => before ?? []);
      setNotice({ text: messageOf(err), isError: true });
    }
  }, []);
  const loadArrived = useCallback(async () => {
    try { setArrived(await api.orderList.getArrived({ page: arrivedPage, limit: rows })); } catch (err) { setNotice({ text: messageOf(err), isError: true }); }
  }, [arrivedPage, rows]);

  useEffect(() => { void load(); void loadProducts().then(setProducts, () => {}); }, [load]);
  useEffect(() => { if (tab === 'arrived') void loadArrived(); }, [tab, loadArrived]);
  useLiveRefresh(() => { void load(); if (tab === 'arrived') void loadArrived(); }, REFRESH_SECONDS, true);

  const finder = useMemo(() => productFinder(products), [products]);
  const listed = useMemo(() => new Set((items ?? []).map((item) => item.product_id)), [items]);
  const numberOf = useMemo(() => new Map((items ?? []).map((item, i) => [item.product_id, i + 1])), [items]);
  const shown = pageOf(items ?? [], page, rows);

  // Goes to the quantity of a line once it is on the screen.
  useEffect(() => {
    if (next.current === null) return;
    const field = document.getElementById(`needed-${next.current}`) as HTMLInputElement | null;
    if (!field) return;
    next.current = null;
    if (field.disabled) search.current?.focus();
    else field.focus();
  });
  useEffect(() => {
    if (flash === null) return;
    const timer = setTimeout(() => setFlash(null), 2500);
    return () => clearTimeout(timer);
  }, [flash]);

  /** Runs a change, shows the list as it is afterwards, and says what was done. */
  async function run(work: () => Promise<NoticeText | null>) {
    try {
      setNotice(await work());
    } catch (err) {
      setNotice({ text: messageOf(err), isError: true });
    }
    await load();
  }

  async function add(input: { product_id?: number; name?: string }) {
    setTab('needed');
    await run(async () => {
      const { item, already } = await api.orderList.add(input);
      const list = await api.orderList.getAll();
      setItems(list);
      setPage(Math.floor(list.findIndex((other) => other.id === item.id) / rows) + 1);
      setFlash(item.id);
      next.current = item.id;
      const name = isolated(item.name);
      return already
        ? { text: t('{{name}} is on the list already', { name }) }
        : { text: t('{{name}} is on the list', { name }), undo: () => void run(async () => { await api.orderList.remove(item.id); return { text: t('{{name}} removed', { name }) }; }) };
    });
  }

  const addLow = () => run(async () => {
    const { ids } = await api.orderList.addMany(low.slice(0, AT_ONCE).map((p) => ({ product_id: p.product_id, quantity: p.packs })));
    setPage(Infinity);
    return {
      text: t('Added to the list: {{count}}', { count: ids.length }),
      undo: () => void run(async () => {
        for (const id of ids) await api.orderList.remove(id);
        return { text: t('Removed from the list: {{count}}', { count: ids.length }) };
      }),
    };
  });

  const remove = useStable((item: NeededItem) => {
    const name = isolated(item.name);
    void run(async () => {
      await api.orderList.remove(item.id);
      return { text: t('{{name}} removed', { name }), undo: () => void run(async () => { const back = await api.orderList.restore(item.id); setFlash(back.id); return null; }) };
    });
  });
  const save = useStable(async (item: NeededItem, change: { quantity?: number | null; unit?: NeededUnit; unit_name?: string }) => {
    try {
      const saved = await api.orderList.update(item.id, change);
      setItems((list) => list && list.map((other) => (other.id === saved.id ? saved : other)));
    } catch (err) {
      setNotice({ text: messageOf(err), isError: true });
      await load();
    }
  });
  const toSearch = useStable(() => search.current?.focus());

  const arrivedPages = arrived?.totalPages ?? 1;
  const tabButton = (id: typeof tab, text: string) => (
    <button
      type="button" aria-pressed={tab === id} onClick={() => setTab(id)}
      className={cn('rounded-sm px-3 py-1.5 text-sm transition-colors', tab === id ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground')}
    >{text}</button>
  );
  return (
    <div className="flex h-full flex-col gap-2.5 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="me-auto">
          <h2 className="text-lg font-semibold">{t('What we need')}</h2>
          <p className="text-sm text-muted-foreground">{t('One list for the whole shop, without a supplier. You decide how many, or leave it open.')}</p>
        </div>
        <Button variant="outline" className="gap-1.5" disabled={!items?.length} onClick={() => setSending(true)}><Send className="h-4 w-4" />{t('Send or print the list')}</Button>
        {onArrived && <Button className="gap-1.5" onClick={onArrived}><PackageCheck className="h-4 w-4" />{t('Goods arrived')}</Button>}
      </div>

      <ProductSearch
        inputRef={search} label={t('What is missing')} placeholder={t('Type or scan what is missing')}
        products={products} finder={finder} listed={listed}
        about={(p) => (numberOf.has(p.id)
          ? <span className="text-success">{t('number {{n}} on the list', { n: numberOf.get(p.id) })}</span>
          : p.total_stock_base ? <bdi>{t('In stock')}: {formatQuantity(p.total_stock_base, p.parent_unit, p.child_unit, p.conversion_factor)}</bdi> : <span className="text-destructive">{t('Sold out')}</span>)}
        onPick={(p) => void add({ product_id: p.id })}
        onNew={({ name }) => { if (name) void add({ name }); else setNotice({ text: t('No product has this barcode. Type its name.'), isError: true }); }}
      />

      {low.length > 0 && tab === 'needed' && (
        <div className="flex items-center gap-3 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-sm">
          <p className="min-w-0 flex-1 truncate"><b>{t('More products are running low: {{count}}', { count: low.length })}</b> · <bdi>{low.slice(0, 5).map((p) => p.name).join(', ')}{low.length > 5 && ' …'}</bdi></p>
          {canSeeWhy
            ? <Button size="sm" variant="outline" onClick={() => navigate('/inventory', { state: { tab: 'buy' } })}>{t('Look what to buy')}</Button>
            : <Button size="sm" variant="outline" onClick={() => void addLow()}>{t('Add them all')}</Button>}
        </div>
      )}

      <div className="flex min-h-0 flex-1 flex-col">
        <div className="flex items-center gap-3 pb-2">
          <div className="flex shrink-0 rounded-md border p-0.5">
            {tabButton('needed', `${t('Still needed')} (${items?.length ?? 0})`)}
            {tabButton('arrived', t('Arrived'))}
          </div>
          <Notice notice={notice} className="ms-2" />
          {tab === 'needed'
            ? <PageTurner page={shown.page} pages={shown.pages} onPageChange={setPage} />
            : (
              <>
                <Button size="sm" variant="ghost" className="gap-1.5" onClick={() => setShowsEarlier(true)}><History className="h-3.5 w-3.5" />{t('Earlier orders')}</Button>
                <PageTurner page={arrivedPage} pages={arrivedPages} onPageChange={setArrivedPage} />
              </>
            )}
        </div>
        <div className={cn(GRID, COLUMNS[tab], 'h-9 shrink-0 rounded-t-md border bg-muted/60 text-xs font-medium text-muted-foreground')}>
          <span>#</span><span>{t('Product')}</span>
          {tab === 'needed'
            ? <><span>{t('In stock')}</span><span>{t('How many you want')}</span><span>{t('Written')}</span><span /></>
            : <><span>{t('How many came')}</span><span>{t('Supplier')}</span><span>{t('Invoice')}</span></>}
        </div>
        <div ref={box} className="min-h-0 flex-1 overflow-hidden rounded-b-md border border-t-0">
          {tab === 'needed' && shown.rows.map((item, i) => (
            <NeededRow
              key={item.id} item={item} number={shown.first + i + 1} isMarked={flash === item.id}
              canChange={canManage || item.user_id === me} onSave={save} onRemove={remove} onDone={toSearch}
            />
          ))}
          {tab === 'arrived' && arrived?.data.map((item, i) => (
            <div key={item.id} className={cn(GRID, COLUMNS.arrived, 'border-b text-sm')} style={{ height: ROW }}>
              <span className="text-muted-foreground">{(arrived.page - 1) * arrived.limit + i + 1}</span>
              <bdi className="truncate font-medium">{item.name}</bdi>
              <bdi className="truncate">{formatQuantity(item.quantity_base, item.parent_unit, item.child_unit, item.conversion_factor)}</bdi>
              <bdi className="truncate">{item.supplier_name ?? t('No supplier')}</bdi>
              <button type="button" className="truncate text-start text-primary hover:underline" onClick={() => onOpenInvoice(item.purchase_id)}>
                <bdi>{dayText(item.arrived_at)}</bdi> · <bdi>{item.invoice_reference || item.purchase_number}</bdi>
              </button>
            </div>
          ))}
          {items?.length === 0 && tab === 'needed' && <Empty title={t('Nothing is missing')} text={t('Type above what runs out. The till can write it here as well.')} />}
          {arrived?.total === 0 && tab === 'arrived' && <Empty title={t('Nothing has arrived yet')} text={t('What comes on an invoice ticks itself off the list.')} />}
        </div>
      </div>

      {isSending && items && <SendListDialog items={items} onClose={() => setSending(false)} />}
      {showsEarlier && <EarlierOrders onClose={() => setShowsEarlier(false)} onOpenInvoice={onOpenInvoice} />}
    </div>
  );
}

function Empty({ title, text }: { title: string; text: string }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-1 p-6 text-center">
      <ClipboardCheck className="mb-1 h-8 w-8 text-muted-foreground/50" />
      <p className="font-medium">{title}</p>
      <p className="text-sm text-muted-foreground">{text}</p>
    </div>
  );
}

const SAVE_AFTER_MS = 700;

interface NeededRowProps {
  item: NeededItem;
  number: number;
  isMarked: boolean;
  canChange: boolean;
  onSave: (item: NeededItem, change: { quantity?: number | null; unit?: NeededUnit; unit_name?: string }) => void;
  onRemove: (item: NeededItem) => void;
  onDone: () => void;
}

const NeededRow = memo(function NeededRow({ item, number, isMarked, canChange, onSave, onRemove, onDone }: NeededRowProps) {
  const { t } = useTranslation();
  const [typed, setTyped] = useState<number | null | undefined>(undefined); // undefined: as saved
  const quantity = typed === undefined ? item.quantity : typed;
  const latest = useRef({ typed, item });
  latest.current = { typed, item };

  const save = useStable(() => {
    if (typed !== undefined && typed !== item.quantity) onSave(item, { quantity: typed });
  });
  useEffect(() => {
    if (typed === undefined) return;
    if (typed === item.quantity) { setTyped(undefined); return; }
    const timer = setTimeout(save, SAVE_AFTER_MS);
    return () => clearTimeout(timer);
  }, [typed, item.quantity, save]);
  // Turning the page or leaving the screen doesn't lose what was just typed.
  useEffect(() => () => {
    const { typed: last, item: of } = latest.current;
    if (last !== undefined && last !== of.quantity) onSave(of, { quantity: last });
  }, [onSave]);

  const isNew = item.product_id === null;
  const units = isNew
    ? [...new Set([item.parent_unit, ...UNIT_NAMES])].map((unit) => ({ value: unit, label: unitLabel(unit) }))
    : [{ value: 'parent', label: unitLabel(item.parent_unit) }, ...(item.child_unit ? [{ value: 'child', label: unitLabel(item.child_unit) }] : [])];
  return (
    <div className={cn(GRID, COLUMNS.needed, 'border-b text-sm transition-colors', isMarked && 'bg-primary/15')} style={{ height: ROW }}>
      <span className="tabular-nums text-muted-foreground">{number}</span>
      <bdi className="truncate font-medium" title={item.name}>{item.name}</bdi>
      <span className="truncate text-muted-foreground">
        {isNew ? <Badge variant="outline">{t('New product')}</Badge>
          : item.stock_base > 0 ? <bdi>{formatQuantity(item.stock_base, item.parent_unit, item.child_unit, item.conversion_factor)}</bdi>
          : <span className="font-medium text-destructive">{t('Sold out')}</span>}
        {!isNew && item.daily > 0 && <span className="text-xs"> · {paceText(item.daily, item, t)}</span>}
      </span>
      <div className="flex h-9 rounded-md border border-input focus-within:border-ring" title={canChange ? undefined : t('Somebody else wrote this')}>
        <Input
          id={`needed-${item.id}`} type="number" min={1} step={1} disabled={!canChange} value={quantity ?? ''}
          placeholder={t('How many?')} aria-label={t('How many of {{name}}', { name: item.name })}
          className="h-full min-w-0 flex-1 rounded-e-none border-0 shadow-none"
          onChange={(e) => setTyped(Number(e.target.value) || null)} onBlur={save}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); save(); onDone(); } }}
        />
        <UnitChoice
          value={isNew ? item.parent_unit : item.unit} options={units} disabled={!canChange} label={t('Unit')} className="max-w-[6.5rem] border-s"
          onChange={(unit) => onSave(item, isNew ? { unit_name: unit } : { unit: unit as NeededUnit })}
        />
      </div>
      <span className="truncate text-xs text-muted-foreground"><bdi>{dayText(item.created_at)}</bdi>{item.username && <> · <bdi>{item.username}</bdi></>}{item.source === 'till' && ` · ${t('till')}`}</span>
      {canChange ? (
        <Button variant="ghost" size="icon" className="h-9 w-9 text-muted-foreground hover:text-destructive" aria-label={t('Remove {{name}}', { name: item.name })} onClick={() => onRemove(item)}><X className="h-4 w-4" /></Button>
      ) : <span />}
    </div>
  );
});

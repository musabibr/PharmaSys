import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { ClipboardCheck, ClipboardList, Printer, Search, Send } from 'lucide-react';
import { api } from '@/api';
import type { ProductToBuy, ToBuyList } from '@/api/types';
import { readKept, useKept } from '@/hooks/useKept';
import { useLiveRefresh } from '@/hooks/useLiveRefresh';
import { useAnyPermission, useIsAdmin } from '@/hooks/usePermission';
import { useRowsThatFit } from '@/hooks/useRowsThatFit';
import { useStable } from '@/hooks/useStable';
import { cn, formatAmount, formatQuantity, pageOf, unitLabel } from '@/lib/utils';
import { useNumberSetting, useSettingsStore } from '@/stores/settings.store';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Choice } from '@/components/ui/choice';
import { PageTurner } from '@/components/ui/data-pagination';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Notice, type NoticeText } from '@/components/purchases/Notice';
import { SendListDialog } from '@/components/purchases/SendListDialog';
import { todayLocalISO } from '../../../../core/common/dates';
import { chosenOf, emptyDraft, enoughOf, groupsOf, namedLike, packsOf, reasonText, type Draft, type Group } from './buy';
import { printToBuy } from './print-buy';

const ROW = 52;
const REFRESH_SECONDS = 60;
const DAYS = [7, 14, 30, 60];
/** As many as the server takes at once. */
const AT_ONCE = 500;
const GRID = 'grid grid-cols-[2rem_1.5rem_minmax(0,1fr)_7.5rem_6rem_6rem_minmax(0,10rem)_10rem] items-center gap-3 px-3';
const DRAFT = 'to-buy';
/** More is a barcode that was scanned into the box: the number goes back to what it was. */
const MOST_PACKS = 99_999;

const messageOf = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** One list of what the shop has to buy, with the reason and a number. From here it goes on the order list. */
export function BuyTab() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const isAdmin = useIsAdmin();
  const canOpenList = useAnyPermission(['purchases.view', 'purchases.manage']);
  const setSetting = useSettingsStore((s) => s.setSetting);
  const ofShop = useNumberSetting('buy_for_days');
  const [days, setDays] = useState(ofShop);
  const [list, setList] = useState<ToBuyList | null>(null);
  const [group, setGroup] = useState<Group>('all');
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [notice, setNotice] = useState<NoticeText | null>(null);
  const [isSaving, setSaving] = useState(false);
  const [isSending, setSending] = useState(false);
  const [draft, setDraft] = useState<Draft>(() => {
    const kept = readKept<Draft>(DRAFT);
    return kept?.day === todayLocalISO() ? kept : emptyDraft(todayLocalISO());
  });
  useKept(DRAFT, draft.off.length > 0 || Object.keys(draft.packs).length > 0 ? draft : null);
  const [box, rows] = useRowsThatFit(ROW);
  const asked = useRef(0);

  const load = useCallback(async () => {
    const mine = ++asked.current;
    try {
      const next = await api.orderList.getToBuy(days);
      if (mine === asked.current) setList(next);
    } catch (err) {
      if (mine !== asked.current) return;
      setList((before) => before ?? { days, products: [] });
      setNotice({ text: messageOf(err), isError: true });
    }
  }, [days]);
  useEffect(() => { void load(); }, [load]);
  useLiveRefresh(() => void load(), REFRESH_SECONDS, true);

  const groups = useMemo(() => groupsOf(list?.products ?? []), [list]);
  const current: Group = groups[group].length > 0 ? group : 'all';
  /** Searching shows a part of the list. What is ticked stays what it is. */
  const found = useMemo(() => namedLike(groups[current], search), [groups, current, search]);
  const shown = pageOf(found, page, rows);
  const chosen = chosenOf(groups[current], draft);
  const off = useMemo(() => new Set(draft.off), [draft.off]);

  function chooseDays(next: number) {
    setDays(next);
    setPage(1);
    setDraft((now) => ({ ...now, packs: {} })); // these were for another number of days
    if (isAdmin) setSetting('buy_for_days', String(next)).catch((err) => setNotice({ text: messageOf(err), isError: true }));
  }
  const tick = useStable((id: number) => setDraft((now) => ({ ...now, off: now.off.includes(id) ? now.off.filter((other) => other !== id) : [...now.off, id] })));
  const setPacks = useStable((id: number, packs: number | null) => setDraft((now) => {
    const { [id]: _before, ...others } = now.packs;
    return { ...now, packs: packs === null ? others : { ...others, [id]: packs } };
  }));
  const tickAll = () => setDraft((now) => {
    const here = new Set(groups[current].map((p) => p.product_id));
    const others = now.off.filter((id) => !here.has(id));
    return { ...now, off: chosen.length > 0 ? [...others, ...here] : others };
  });
  /** Enter goes on to the next number, also over the end of the page. */
  const goOn = useStable((row: number) => {
    const next = document.getElementById(`buy-${row + 1}`) as HTMLInputElement | null;
    if (next) next.focus();
    else if (shown.page < shown.pages) setPage(shown.page + 1);
  });

  async function put() {
    setSaving(true);
    const ids: number[] = [];
    try {
      for (let from = 0; from < chosen.length; from += AT_ONCE) ids.push(...(await api.orderList.addMany(chosen.slice(from, from + AT_ONCE))).ids);
      setNotice({ text: t('On the order list now: {{count}}', { count: ids.length }), undo: () => void takeBack(ids) });
      setPage(1);
    } catch (err) {
      setNotice({ text: messageOf(err), isError: true });
    }
    setSaving(false);
    await load();
  }
  async function takeBack(ids: number[]) {
    setNotice(null);
    setSaving(true);
    try {
      for (const id of ids) await api.orderList.remove(id);
      setNotice({ text: t('Removed from the list: {{count}}', { count: ids.length }) });
    } catch (err) {
      setNotice({ text: messageOf(err), isError: true });
    }
    setSaving(false);
    await load();
  }

  const names: Record<Group, string> = {
    all: t('All'), sold_out: t('Sold out'), runs_out: t('Soon used up'), below_minimum: t('Below your minimum'), listed: t('On the order list already'),
  };
  if (!list) return <div className="space-y-3 pt-3"><Skeleton className="h-10 w-full" /><Skeleton className="h-64 w-full" /></div>;
  const isListed = current === 'listed';

  return (
    <div className="flex h-full flex-col gap-2.5 pt-2">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-lg font-semibold">{t('What to buy')}</h2>
        <div className="ms-3 flex items-center gap-1.5" role="group" aria-label={t('so that it is enough for so many days')}>
          <span className="text-sm text-muted-foreground">{t('so that it is enough for')}</span>
          {DAYS.map((n) => <Choice key={n} className="min-w-11" chosen={days === n} onClick={() => chooseDays(n)}>{n}</Choice>)}
          <span className="text-sm text-muted-foreground">{t('days')}</span>
        </div>
        <div className="relative ms-auto w-60">
          <Search className="pointer-events-none absolute start-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} className="h-9 ps-8" placeholder={t('Search products...')} aria-label={t('Search products...')}
            onKeyDown={(e) => { if (e.key === 'Escape' && search) { e.stopPropagation(); setSearch(''); } }} />
        </div>
        <Button variant="outline" className="gap-1.5" disabled={found.length === 0} title={t('With stock, minimum and reasons')}
          onClick={() => printToBuy(found, (p) => packsOf(p, draft), names[current], i18n.language, t)}><Printer className="h-4 w-4" />{t('Print')}</Button>
        <Button variant="outline" className="gap-1.5" disabled={chosen.length === 0} onClick={() => setSending(true)}><Send className="h-4 w-4" />{t('Send the list')}</Button>
      </div>

      <div className="flex min-h-9 flex-wrap items-center gap-1.5">
        {(Object.keys(names) as Group[]).filter((g) => g === 'all' || groups[g].length > 0).map((g) => (
          <Choice key={g} className={cn('px-3', g === 'listed' && 'ms-3')} chosen={current === g} onClick={() => { setGroup(g); setPage(1); }}>
            {names[g]} <span className="ms-1 opacity-80">{formatAmount(groups[g].length)}</span>
          </Choice>
        ))}
        <PageTurner className="ms-auto" page={shown.page} pages={shown.pages} onPageChange={setPage} />
      </div>

      <div className="flex min-h-0 flex-1 flex-col">
        <div className={cn(GRID, 'h-9 shrink-0 rounded-t-md border bg-muted/60 text-xs font-medium text-muted-foreground')}>
          <span>#</span>
          {isListed ? <span /> : (
            <input type="checkbox" className="h-5 w-5 accent-primary" aria-label={t('Tick all')} checked={chosen.length > 0 && chosen.length === groups[current].length}
              ref={(field) => { if (field) field.indeterminate = chosen.length > 0 && chosen.length < groups[current].length; }} onChange={tickAll} />
          )}
          <span>{t('Product, and why')}</span><span>{t('In stock')}</span><span>{t('Minimum')}</span><span>{t('Enough for')}</span><span>{list.products.some((p) => p.last_bought) && t('Bought last from')}</span><span>{!isListed && t('How many to buy')}</span>
        </div>
        <div ref={box} className="min-h-0 flex-1 overflow-hidden rounded-b-md border border-t-0">
          {shown.rows.map((p, i) => (
            <BuyRow key={p.product_id} product={p} number={shown.first + i + 1} why={reasonText(p, i18n.language, t)} enough={enoughOf(p, i18n.language)}
              isOff={off.has(p.product_id)} packs={packsOf(p, draft)} onTick={tick} onPacks={setPacks} onDone={goOn} />
          ))}
          {found.length === 0 && groups[current].length > 0 && <p className="p-10 text-center text-sm text-muted-foreground">{t('No products match your search')}</p>}
          {groups[current].length === 0 && (
            <div className="flex h-full flex-col items-center justify-center gap-1 p-6 text-center">
              <ClipboardCheck className="mb-1 h-8 w-8 text-muted-foreground/50" />
              <p className="font-medium">{groups.listed.length > 0 ? t('Everything that is missing is on the order list') : t('Nothing has to be bought')}</p>
              <p className="text-sm text-muted-foreground">{groups.listed.length > 0 ? t('Of everything else there is enough. Days: {{count}}', { count: days }) : t('There is enough of everything for {{count}} days.', { count: days })}</p>
            </div>
          )}
        </div>
      </div>

      <div className="flex min-h-11 items-center gap-3">
        <Notice notice={notice}>
          <span className="text-muted-foreground">{t('Counted from the last 30 days on which a product was in stock.')}</span>
        </Notice>
        {canOpenList && groups.listed.length > 0 && (
          <Button variant="outline" className="h-11 gap-1.5" onClick={() => navigate('/purchases', { state: { tab: 'orders' } })}><ClipboardList className="h-4 w-4" />{t('Open the order list')}</Button>
        )}
        {!isListed && <Button className="h-11 px-5" disabled={isSaving || chosen.length === 0} onClick={() => void put()}>{t('Put {{count}} on the order list', { count: chosen.length })}</Button>}
      </div>

      {isSending && (
        <SendListDialog
          items={groups[current].filter((p) => !off.has(p.product_id)).map((p) => ({ ...p, quantity: packsOf(p, draft), unit: 'parent' }))}
          onClose={() => setSending(false)}
        />
      )}
    </div>
  );
}

interface BuyRowProps {
  product: ProductToBuy;
  number: number;
  why: string;
  enough: string;
  isOff: boolean;
  packs: number;
  onTick: (id: number) => void;
  onPacks: (id: number, packs: number | null) => void;
  onDone: (row: number) => void;
}

const BuyRow = memo(function BuyRow({ product: p, number, why, enough, isOff, packs, onTick, onPacks, onDone }: BuyRowProps) {
  const { t } = useTranslation();
  const [typed, setTyped] = useState<string | null>(null); // while it is being typed, it may be empty
  const isListed = p.needed_id !== null;
  const quantity = (base: number) => formatQuantity(base, p.parent_unit, p.child_unit, p.conversion_factor);
  return (
    <div className={cn(GRID, 'border-b text-sm', isOff && !isListed && 'opacity-60')} style={{ height: ROW }}>
      <span className="tabular-nums text-muted-foreground">{number}</span>
      {isListed ? <span /> : <input type="checkbox" className="h-5 w-5 accent-primary" checked={!isOff} aria-label={t('Buy {{name}}', { name: p.name })} onChange={() => onTick(p.product_id)} />}
      <span className="min-w-0">
        <span className="truncate-name block font-medium" title={p.name}>{p.name}</span>
        <span className={cn('block truncate text-xs text-muted-foreground', p.last_day && 'text-destructive')} title={why}>{why}</span>
      </span>
      <span className={cn('text-xs leading-tight tabular-nums', p.stock_base <= 0 && 'font-medium text-destructive')}>{p.stock_base > 0 ? quantity(p.stock_base) : t('Sold out')}</span>
      <span className="text-xs leading-tight tabular-nums text-muted-foreground">{p.min_stock_level > 0 ? quantity(p.min_stock_level * p.conversion_factor) : '–'}</span>
      <span className="text-xs leading-tight tabular-nums text-muted-foreground">{enough}</span>
      <span className="min-w-0 text-xs text-muted-foreground">
        {p.last_bought && (
          <>
            <span className="truncate-name block" title={p.last_bought.supplier_name ?? undefined}>{p.last_bought.supplier_name ?? t('No supplier')}</span>
            <span className="block truncate">{t('for {{amount}} SDG', { amount: formatAmount(p.last_bought.cost_per_parent) })}</span>
          </>
        )}
      </span>
      {isListed ? <Badge variant="outline" className="w-fit">{t('On the order list')}</Badge> : (
        <div className="flex h-9 items-center rounded-md border border-input focus-within:border-ring">
          <Input
            id={`buy-${number}`} type="number" min={1} step={1} value={typed ?? packs} aria-label={t('How many of {{name}}', { name: p.name })}
            className="h-full w-20 rounded-e-none border-0 text-end tabular-nums shadow-none"
            onChange={(e) => {
              setTyped(e.target.value);
              const n = Number(e.target.value);
              onPacks(p.product_id, Number.isInteger(n) && n > 0 && n <= MOST_PACKS ? n : null);
              if (isOff) onTick(p.product_id);
            }}
            onBlur={() => setTyped(null)}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); onDone(number); } }}
          />
          <span className="truncate px-2 text-muted-foreground">{unitLabel(p.parent_unit)}</span>
        </div>
      )}
    </div>
  );
});

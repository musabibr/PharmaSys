import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CircleAlert, CircleCheck, Search, Undo2, X } from 'lucide-react';
import { api } from '@/api';
import type { FoundSales, SaleForReturn, Transaction } from '@/api/types';
import { usePermission } from '@/hooks/usePermission';
import { useStable } from '@/hooks/useStable';
import { PrintReceipt } from '@/components/receipt-printer/PrintReceipt';
import { soldQuantity } from '@/lib/receipt';
import { cn, formatAmount, isolated } from '@/lib/utils';
import { dayText, momentText } from '@/lib/when';
import { invalidateProducts } from '@/stores/products.store';
import { useScanner } from '@/components/pos/useScanner';
import { OpenShiftModal } from '@/components/pos/OpenShiftModal';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { goodsOfSale } from '../../../../core/common/goods-back';
import { numberDay, receiptNumber, shortNumber } from '../../../../core/common/receipt-code';
import type { CreateReturnItemInput } from '../../../../core/types/models';
import { mostOf, startOf } from './chosen';
import { RefundText, SaleToReturn, type ChosenGoods } from './SaleToReturn';

const TYPING_MS = 250;
/** So many goods of a sale are named in the list. */
const NAMED = 3;

interface Found extends Pick<FoundSales, 'sales' | 'how'> { text: string }

/** What just came back, and how to go on with it after Undo. */
interface Saved {
  back: Transaction;
  sale: SaleForReturn;
  chosen: ChosenGoods;
  note: string;
  apart: string[];
}

interface GoodsBackDialogProps {
  /** The sale somebody came from, or the receipt that was scanned elsewhere. */
  start: { saleId?: number; scanned?: string };
  onClose: () => void;
  /** Something came back, or was undone. */
  onChange?: () => void;
}

/** Goods come back: find the sale, choose what comes back, and see how much to give the customer. */
export function GoodsBackDialog({ start, onClose, onChange }: GoodsBackDialogProps) {
  const { t } = useTranslation();
  const [text, setText] = useState(start.scanned ?? '');
  const [found, setFound] = useState<Found | null>(null);
  const [error, setError] = useState('');
  /** The server said no, so trying again is of no use. */
  const [isRefused, setIsRefused] = useState(false);
  const [sale, setSale] = useState<SaleForReturn | null>(null);
  const [chosen, setChosen] = useState<ChosenGoods>({});
  const [note, setNote] = useState('');
  const [saved, setSaved] = useState<Saved | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const [isOpeningShift, setIsOpeningShift] = useState(false);
  const window = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLInputElement>(null);

  const fail = (err: unknown) => {
    const { message, statusCode = 0 } = err as Error & { statusCode?: number };
    setError(message);
    setIsRefused(statusCode >= 400 && statusCode < 500);
  };

  const open = useStable(async (id: number, before?: Pick<Saved, 'chosen' | 'note'>) => {
    try {
      const next = await api.transactions.getForReturn(id);
      setSale(next);
      if (sale?.id !== id || before) { setChosen(before?.chosen ?? {}); setNote(before?.note ?? ''); }
      setSaved(null);
      setError('');
    } catch (err) {
      fail(err);
    }
  });

  const latest = useRef(0);
  const look = useStable(async (typed: string, isEnter = false) => {
    const request = ++latest.current;
    try {
      const { sale_id, sales, how } = await api.transactions.findForReturn(typed);
      if (request !== latest.current) return;
      if (typed) setError('');
      if (sale_id) { setText(''); await open(sale_id); return; }
      setFound({ text: typed, sales, how });
      if (isEnter && sales.length > 0) await open(sales[0].id);
    } catch (err) {
      if (request === latest.current) fail(err);
    }
  });

  useEffect(() => { if (start.saleId) void open(start.saleId); }, [start.saleId, open]);
  const typed = text.trim();
  useEffect(() => {
    const timer = setTimeout(() => void look(typed), typed && typed !== start.scanned ? TYPING_MS : 0);
    return () => clearTimeout(timer);
  }, [typed, start.scanned, look]);

  const isChosen = sale !== null && Object.values(chosen).some(({ quantity }) => quantity > 0);

  /** A receipt opens its sale. A box of the open sale is one more that comes back. */
  function onScan(code: string) {
    const receipt = receiptNumber(code);
    if (sale && receipt === sale.transaction_number) return;
    const goods = sale && !receipt ? goodsOfSale(sale.items, sale.returned) : [];
    const product = goods.find(({ rows: [row], left }) => row.barcode === code && left > 0);
    if (isChosen && receipt) {
      setError(t('Finish this sale first with “Take back”, or leave it with “Another sale”.'));
    } else if (product) {
      const now = chosen[product.product_id] ?? startOf(product);
      setChosen({ ...chosen, [product.product_id]: { ...now, quantity: Math.min(now.quantity + 1, mostOf(product, now.unit)) } });
      window.current?.querySelector(`[data-product="${product.product_id}"]`)?.scrollIntoView({ block: 'nearest' });
    } else if (goods.length > 0) {
      setError(t('The box you scanned is not from this sale, or it has come back already.'));
    } else {
      setText(code);
      void look(code);
      setTimeout(() => box.current?.select());
    }
  }
  useScanner(onScan, box, window);

  async function save(items: CreateReturnItemInput[], apart: string[]) {
    if (!sale || isBusy) return;
    setIsBusy(true);
    setError('');
    try {
      const back = await api.transactions.createReturn({ original_transaction_id: sale.id, items, notes: note.trim() || undefined });
      setSaved({ back, sale, chosen, note, apart });
      setSale(null);
      setText('');
      void look('');
      invalidateProducts();
      onChange?.();
    } catch (err) {
      await open(sale.id);
      fail(err);
    } finally {
      setIsBusy(false);
    }
  }

  async function undo() {
    if (!saved || isBusy) return;
    setIsBusy(true);
    try {
      await api.transactions.void(saved.back.id, t('Undone right after it was saved'));
      await open(saved.sale.id, saved);
      invalidateProducts();
      onChange?.();
    } catch (err) {
      fail(err);
    } finally {
      setIsBusy(false);
    }
  }

  function toSearch() {
    setSale(null);
    setError('');
  }

  return (
    <Dialog open onOpenChange={(isOpen) => { if (!isOpen) onClose(); }}>
      <DialogContent
        ref={window} aria-describedby={undefined}
        className="flex h-[min(44rem,92vh)] max-w-3xl flex-col gap-2.5 !p-0"
        onOpenAutoFocus={(e) => { if (box.current) { e.preventDefault(); box.current.focus(); } }}
        onEscapeKeyDown={(e) => { if (sale && sale.id !== start.saleId) { e.preventDefault(); toSearch(); } }}
        onInteractOutside={(e) => { if (isChosen) e.preventDefault(); }}
      >
        <DialogTitle className="flex items-center gap-2 px-5 pb-1 pt-4"><Undo2 className="h-5 w-5" />{t('Goods come back')}</DialogTitle>

        {sale ? (
          <SaleToReturn
            key={sale.id} sale={sale} chosen={chosen} onChoose={(next) => { setChosen(next); setError(''); }} note={note} onNote={setNote}
            error={error} isSaving={isBusy} onOpenShift={() => setIsOpeningShift(true)} onBack={toSearch} onSave={save}
          />
        ) : (
          <>
            {saved && <SavedNow saved={saved} isBusy={isBusy} onUndo={undo} />}
            <SaleFinder box={box} text={text} onText={setText} found={found} error={error} onEnter={() => void look(typed, true)} onRetry={isRefused ? undefined : () => void look(typed)} onOpen={(id) => void open(id)} />
          </>
        )}
      </DialogContent>
      {isOpeningShift && <OpenShiftModal open onOpenChange={() => { setIsOpeningShift(false); if (sale) void open(sale.id); }} />}
    </Dialog>
  );
}

/** What was just done. Nothing has to be closed: the next receipt can be scanned. */
function SavedNow({ saved: { back, apart }, isBusy, onUndo }: { saved: Saved; isBusy: boolean; onUndo: () => void }) {
  const { t } = useTranslation();
  const mayUndo = usePermission('finance.transactions.void');
  return (
    <div role="status" className="mx-5 space-y-1.5 rounded-md border border-success/40 bg-success/10 px-4 py-3">
      <p className="flex items-center gap-2 text-sm"><CircleCheck className="h-4 w-4 shrink-0 text-success" />{apart.length > 0 ? t('Saved') : t('Saved. The goods are back in stock.')}</p>
      <RefundText total={back.total_amount} cash={back.cash_tendered} bank={back.bank_name} />
      {apart.length > 0 && <p className="text-sm font-medium text-amber-700 dark:text-amber-400">{t('Do not put this on the shelf: {{names}}', { names: apart.map(isolated).join(' · ') })}</p>}
      <PrintReceipt sale={back}>
        {mayUndo && <Button type="button" variant="outline" className="min-h-9 gap-1.5 hover:bg-muted hover:text-foreground" disabled={isBusy} onClick={onUndo}><Undo2 className="h-4 w-4" />{t('Undo')}</Button>}
      </PrintReceipt>
    </div>
  );
}

interface SaleFinderProps {
  box: React.RefObject<HTMLInputElement>;
  text: string;
  onText: (text: string) => void;
  found: Found | null;
  error: string;
  /** Enter was faster than the list. */
  onEnter: () => void;
  onRetry?: () => void;
  onOpen: (saleId: number) => void;
}

/** One box for whatever the customer has: the receipt, its number, the goods or his name. */
function SaleFinder({ box, text, onText, found, error, onEnter, onRetry, onOpen }: SaleFinderProps) {
  const { t } = useTranslation();
  const seesAll = usePermission('finance.transactions.return');
  /** The row Enter opens. */
  const [marked, setMarked] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const sales = error ? [] : found?.sales ?? [];
  const isFresh = found?.text === text.trim();
  useEffect(() => { setMarked(0); }, [found]);

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (!isFresh) onEnter();
      else if (sales[marked]) onOpen(sales[marked].id);
    }
    if (e.key === 'Escape' && text) { e.preventDefault(); e.stopPropagation(); onText(''); }
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && sales.length > 0) {
      e.preventDefault();
      const next = Math.min(sales.length - 1, Math.max(0, marked + (e.key === 'ArrowDown' ? 1 : -1)));
      setMarked(next);
      list.current?.querySelector(`[data-sale="${sales[next].id}"]`)?.scrollIntoView({ block: 'nearest' });
    }
  }

  const hint = t('Scan the receipt, or type its number, a product or the customer');
  const number = receiptNumber(found?.text ?? '');
  const quoted = { text: isolated(found?.text ?? '') };
  return (
    <>
      <div className="relative mx-5">
        <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input ref={box} autoFocus autoComplete="off" spellCheck={false} value={text} onFocus={(e) => e.target.select()} onChange={(e) => onText(e.target.value)} onKeyDown={onKeyDown} placeholder={hint} aria-label={hint} className="h-11 pe-10 ps-9 text-base" />
        {text && (
          <button type="button" aria-label={t('Clear')} onClick={() => { onText(''); box.current?.focus(); }} className="absolute end-1 top-1/2 flex min-h-9 w-9 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50">
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      {error ? (
        <p role="alert" className="mx-5 flex items-start gap-2 rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
          <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" /><span>{error} {onRetry && <button type="button" className="underline" onClick={onRetry}>{t('Try again')}</button>}</span>
        </p>
      ) : found && (
        <p aria-live="polite" className="px-5 text-xs text-muted-foreground">
          {found.how === 'similar' && sales.length > 0 ? <><b className="text-sm text-amber-700 dark:text-amber-400">{t('Nothing is spelled “{{text}}”', quoted)}</b> {t('These sound or look like it. Click the right one.')}</>
            : found.how === 'other' && sales.length > 0 ? <b className="text-sm text-amber-700 dark:text-amber-400">{t('Not in this strength or form')}</b>
            : sales.length > 0 ? <b className="text-sm text-foreground">{found.text ? t('Found, the latest first') : t('The last sales')}</b>
            : !found.text ? t('Nothing has been sold yet.') : (
              <>
                <b className="block text-sm text-destructive">
                  {number ? t('There is no receipt {{number}} of {{day}}', { number: isolated(shortNumber(number)), day: isolated(dayText(numberDay(number))) })
                    : t('No sale found for “{{text}}”', quoted)}
                </b>
                {t('Try the number on the receipt, a product, or the name or phone of the customer.')} {!seesAll && t('You see only what you sold yourself.')}
              </>
            )}
        </p>
      )}

      <div ref={list} className="min-h-0 flex-1 overflow-y-auto border-t px-3">
        {sales.length > 0 && (
          <table className="w-full text-sm">
            <thead className="sticky top-0 z-10 whitespace-nowrap bg-background text-xs text-muted-foreground">
              <tr>
                <th className="p-2 text-end font-medium">{t('#')}</th>
                <th className="p-2 text-start font-medium">{t('Receipt')}</th>
                <th className="p-2 text-start font-medium">{t('Day and time')}</th>
                <th className="p-2 text-start font-medium">{t('Sold by')}</th>
                <th className="w-full p-2 text-start font-medium">{t('What was bought')}</th>
                <th className="p-2 text-end font-medium">{t('Amount')}</th>
              </tr>
            </thead>
            <tbody>
              {sales.map((sale, index) => (
                <tr
                  key={sale.id} data-sale={sale.id} onClick={() => onOpen(sale.id)}
                  className={cn('cursor-pointer border-t align-top hover:bg-muted', index === marked && 'bg-primary/10', sale.is_voided && 'opacity-60')}
                >
                  <td className="p-2 text-end tabular-nums text-muted-foreground">{index + 1}</td>
                  <td className="p-2"><button type="button" className="rounded text-sm font-semibold tabular-nums text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50">{shortNumber(sale.transaction_number)}</button></td>
                  <td className="whitespace-nowrap p-2 tabular-nums"><bdi>{momentText(sale.created_at)}</bdi></td>
                  <td className="p-2"><bdi>{sale.username}</bdi></td>
                  <td className="p-2">
                    {sale.goods.slice(0, NAMED).map((goods, i) => <span key={i} className="block"><bdi>{goods.product_name}</bdi> · <bdi className="whitespace-nowrap">{soldQuantity(goods)}</bdi></span>)}
                    {sale.goods.length > NAMED && <span className="text-muted-foreground">{t('and {{count}} more', { count: sale.goods.length - NAMED })}</span>}
                    {sale.customer_name && <b className="block font-medium"><bdi>{sale.customer_name}</bdi></b>}
                  </td>
                  <td className="whitespace-nowrap p-2 text-end tabular-nums">
                    {formatAmount(sale.total_amount)}
                    {(sale.is_voided || sale.returned_amount > 0) ? <span className="block text-xs text-muted-foreground">{sale.is_voided ? t('cancelled') : sale.returned_amount >= sale.total_amount ? t('all came back') : t('{{amount}} came back', { amount: formatAmount(sale.returned_amount) })}</span> : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}

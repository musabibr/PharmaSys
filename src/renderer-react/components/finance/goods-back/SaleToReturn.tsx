import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, CircleAlert, Minus, Plus, StickyNote } from 'lucide-react';
import { localMessage } from '@/api';
import type { SaleForReturn } from '@/api/types';
import { receiptLines, soldQuantity } from '@/lib/receipt';
import { cn, formatAmount, formatExpiryMMYY, formatQuantity, isolated, unitLabel } from '@/lib/utils';
import { dayText, momentText, timeText } from '@/lib/when';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { goodsOfSale, takeBack } from '../../../../core/common/goods-back';
import { shortNumber } from '../../../../core/common/receipt-code';
import { cashOfRefund } from '../../../../core/common/sale-math';
import type { CreateReturnItemInput, UnitType } from '../../../../core/types/models';
import { allOf, asUnit, baseOf, mostOf, needsWhich, startOf, whyApart, type Apart, type Chosen, type SoldProduct } from './chosen';

/** How much of each product comes back. */
export type ChosenGoods = Record<number, Chosen>;

const KEEP_APART: Record<Apart, string> = {
  missing: 'The program has no record of this box any more. Keep it apart until a pharmacist has looked at it.',
  expired: 'It has expired. Do not put it back on the shelf.',
  blocked: 'This batch is not for sale. Do not put it back on the shelf.',
  retired: 'It is not sold here any more. Do not put it back on the shelf.',
};

/** What the customer gets, in cash or the way he paid. */
export function RefundText({ total, cash, bank }: { total: number; cash: number; bank: string | null }) {
  const { t } = useTranslation();
  const inBank = total - cash;
  const name = isolated(bank || t('Bank Transfer'));
  return (
    <>
      {(cash > 0 || !inBank) && <p className="text-2xl font-bold leading-tight tabular-nums">{t('Give the customer {{amount}}', { amount: formatAmount(cash) })}</p>}
      {inBank > 0 && (
        <p className={cn('font-bold leading-tight tabular-nums', cash > 0 ? 'text-base' : 'text-2xl')}>
          {t(cash > 0 ? 'and send back {{amount}} by {{bank}}' : 'Send back {{amount}} by {{bank}}', { amount: formatAmount(inBank), bank: name })}
        </p>
      )}
    </>
  );
}

interface SaleToReturnProps {
  sale: SaleForReturn;
  chosen: ChosenGoods;
  onChoose: (chosen: ChosenGoods) => void;
  note: string;
  onNote: (note: string) => void;
  error: string;
  isSaving: boolean;
  onOpenShift: () => void;
  onBack: () => void;
  onSave: (items: CreateReturnItemInput[], apart: string[]) => void;
}

/** One sale, what was sold and what of it comes back. */
export function SaleToReturn({ sale, chosen, onChoose, note, onNote, error, isSaving, onOpenShift, onBack, onSave }: SaleToReturnProps) {
  const { t } = useTranslation();
  const [isNoting, setIsNoting] = useState(note !== '');
  const goods = goodsOfSale(sale.items, sale.returned);
  const canComeBack = goods.filter((product) => product.left > 0);
  const lines = goods.map((product) => {
    const wanted = chosen[product.product_id] ?? startOf(product);
    const now = { ...wanted, quantity: Math.min(wanted.quantity, mostOf(product, wanted.unit)) };
    const back = takeBack(product, baseOf(product, now), now.batch);
    return { product, now, ...back, base: baseOf(product, now), apart: whyApart(product, back.items) };
  });
  const items = lines.flatMap((line) => line.items);
  const total = lines.reduce((sum, line) => sum + line.refund, 0);
  const cash = cashOfRefund(sale, total);
  const isShort = sale.drawer !== null && cash > sale.drawer;
  const problem = sale.problem ? localMessage(sale.problem) : canComeBack.length === 0 ? t('Everything of this sale has come back already.') : '';

  const choose = (product: SoldProduct, next: Chosen) => onChoose({ ...chosen, [product.product_id]: next });
  const save = () => onSave(items, lines.filter((line) => line.base > 0 && line.apart).map((line) => line.product.rows[0].product_name ?? ''));

  const bank = isolated(sale.bank_name || t('Bank Transfer'));
  const paid = sale.payment_method === 'bank_transfer' ? t('paid by {{bank}}', { bank })
    : sale.payment_method === 'mixed' ? t('paid in cash and by {{bank}}', { bank }) : t('paid in cash');

  return (
    <>
      <div className="flex items-start gap-2.5 px-5">
        <div className="min-w-0 flex-1">
          <h3 className="text-base font-semibold">
            {t('Sale {{number}} of {{day}}, {{time}}', { number: isolated(shortNumber(sale.transaction_number)), day: isolated(dayText(sale.created_at)), time: isolated(timeText(sale.created_at)) })}
          </h3>
          <p className="text-sm text-muted-foreground">
            <bdi>{sale.username}</bdi> · {paid}{sale.customer_name && <> · <bdi>{sale.customer_name}</bdi></>}
          </p>
        </div>
        <Button type="button" variant="outline" autoFocus={problem !== ''} className="min-h-9 shrink-0 gap-1.5 hover:bg-muted hover:text-foreground" onClick={onBack}><ArrowLeft className="h-4 w-4" />{t('Another sale')}</Button>
      </div>

      {problem ? (
        <div className="min-h-0 flex-1 overflow-y-auto px-5">
          <p role="alert" className="flex items-start gap-2 rounded-md bg-amber-500/10 px-3 py-3 text-sm font-medium text-amber-700 dark:text-amber-400"><CircleAlert className="mt-0.5 h-4 w-4 shrink-0" />{problem}</p>
          {sale.returns.length > 0 && (
            <ul className="mt-3 space-y-1 px-1 text-sm">
              {sale.returns.map((back) => (
                <li key={back.id}>
                  <bdi className="tabular-nums">{momentText(back.created_at)}</bdi> · <bdi>{back.username}</bdi> · <b className="tabular-nums">{formatAmount(back.total_amount)}</b>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : (
        <>
          <div className="min-h-0 flex-1 overflow-y-auto border-y">
            <div className="flex min-h-11 items-center gap-2.5 border-b bg-muted/40 px-5 text-xs text-muted-foreground">
              <span className="w-5 text-end">{t('#')}</span>
              <span className="flex-1">{t('What was bought')}</span>
              {canComeBack.length > 1 && (
                <Button
                  type="button" variant="outline" size="sm" className="min-h-9 text-foreground hover:bg-muted hover:text-foreground"
                  onClick={() => onChoose(Object.fromEntries(canComeBack.map((product) => [product.product_id, allOf(product)])))}
                >
                  {t('Everything comes back')}
                </Button>
              )}
            </div>
            {lines.map(({ product, now, base, apart }, index) => (
              <SoldLine key={product.product_id} number={index + 1} product={product} chosen={now} base={base} apart={apart} isFirst={product === canComeBack[0]} onChoose={choose} />
            ))}
          </div>

          <div className="space-y-2 px-5 pb-5">
            {isNoting ? (
              <Input autoFocus={!note} value={note} maxLength={300} onChange={(e) => onNote(e.target.value)} placeholder={t('Why does it come back?')} aria-label={t('Note')} />
            ) : (
              <button type="button" onClick={() => setIsNoting(true)} className="flex min-h-9 items-center gap-1.5 rounded-md text-sm text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50">
                <StickyNote className="h-4 w-4" />{t('Add a note')}
              </button>
            )}
            {error && <p role="alert" className="flex items-start gap-2 rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive"><CircleAlert className="mt-0.5 h-4 w-4 shrink-0" />{error}</p>}
            {isShort && <p role="status" className="text-sm text-amber-700 dark:text-amber-400">{t('The drawer has only {{amount}}. Get more cash first.', { amount: formatAmount(sale.drawer) })}</p>}
            <div className="flex min-h-14 items-center gap-4">
              <div aria-live="polite" className="min-w-0 flex-1">
                {items.length === 0 ? <p className="text-sm text-muted-foreground">{sale.needs_shift ? t('Open your shift first. What you take back is counted in it.') : t('Press + next to what comes back')}</p> : (
                  <>
                    <RefundText total={total} cash={cash} bank={sale.bank_name} />
                    {sale.discount_amount > 0 && <p className="text-xs text-muted-foreground">{t('Less the discount of this sale')}</p>}
                    {sale.payment_method === 'bank_transfer' && <p className="text-xs text-muted-foreground">{t('It was paid by bank, so nothing is taken out of the drawer.')}</p>}
                  </>
                )}
              </div>
              {sale.needs_shift
                ? <Button type="button" className="h-11 shrink-0 px-8 text-base" onClick={onOpenShift}>{t('Open Shift')}</Button>
                : <Button type="button" data-save className="h-11 shrink-0 px-8 text-base" disabled={items.length === 0 || isSaving} onClick={save}>{isSaving ? t('Saving...') : t('Take back')}</Button>}
            </div>
          </div>
        </>
      )}
    </>
  );
}

const STEP = 'flex min-h-9 w-9 items-center justify-center rounded-md hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:opacity-30 disabled:hover:bg-transparent';

interface SoldLineProps {
  number: number;
  product: SoldProduct;
  chosen: Chosen;
  /** The same in small units. */
  base: number;
  apart: Apart | null;
  isFirst: boolean;
  onChoose: (product: SoldProduct, chosen: Chosen) => void;
}

function SoldLine({ number, product, chosen, base, apart, isFirst, onChoose }: SoldLineProps) {
  const { t } = useTranslation();
  const [row] = product.rows;
  const name = row.product_name ?? `#${product.product_id}`;
  const unitName = (unit: UnitType) => unitLabel(unit === 'parent' && row.parent_unit ? row.parent_unit : row.child_unit, 'unit');
  const soldUnit = product.rows.some((sold) => sold.unit_type === 'parent') ? 'parent' : 'child';
  const inWords = (quantity: number) => (product.cf > 1 ? formatQuantity(quantity, row.parent_unit, row.child_unit, product.cf) : `${quantity} ${unitName(soldUnit)}`);
  const sold = receiptLines(product.rows).map((line) =>
    t('sold {{quantity}}, {{price}} each', { quantity: isolated(soldQuantity(line)), price: formatAmount(line.unit_price) }) + (line.discount_percent > 0 ? ` \u2066−${line.discount_percent}%\u2069` : ''));
  const most = mostOf(product, chosen.unit);
  const which = needsWhich(product, base);
  const set = (quantity: number) => onChoose(product, { ...chosen, quantity: Math.min(most, Math.max(0, quantity)) });

  function goOn(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const window = e.currentTarget.closest('[role="dialog"]')!;
    const boxes = [...window.querySelectorAll<HTMLElement>('[data-quantity]')];
    (chosen.quantity > 0 ? window.querySelector<HTMLElement>('[data-save]') : boxes[boxes.indexOf(e.currentTarget) + 1])?.focus();
  }

  return (
    <div className={cn('border-b px-5 py-2 last:border-b-0', base > 0 && 'bg-primary/5')} data-product={product.product_id}>
      <div className="flex items-center gap-2.5">
        <span className="w-5 shrink-0 self-start pt-0.5 text-end text-xs tabular-nums text-muted-foreground">{number}</span>
        <div className={cn('min-w-0 flex-1', product.left === 0 && 'opacity-60')}>
          <p className="text-sm font-medium leading-snug"><bdi>{name}</bdi></p>
          <p className="text-xs text-muted-foreground">
            {sold.join(' + ')}
            {product.back > 0 && product.left > 0 && <b className="font-semibold text-foreground"> · {t('{{quantity}} came back already', { quantity: isolated(inWords(product.back)) })}</b>}
          </p>
          {apart && product.left > 0 && <p className="text-xs font-medium text-amber-700 dark:text-amber-400">{t(KEEP_APART[apart])}</p>}
        </div>
        {product.left === 0 ? <span className="text-sm text-muted-foreground">{t('all of it came back already')}</span> : (
          <div className="flex shrink-0 items-center gap-2">
            {product.cf > 1 && product.left >= product.cf ? (
              <span role="group" aria-label={t('Unit')} className="flex rounded-md border bg-background p-0.5">
                {(['parent', 'child'] as const).map((unit) => (
                  <button
                    key={unit} type="button" aria-pressed={chosen.unit === unit} onClick={() => onChoose(product, asUnit(product, chosen, unit))}
                    className={cn('min-h-8 max-w-24 truncate rounded px-2.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50', chosen.unit === unit ? 'bg-primary font-medium text-primary-foreground' : 'text-muted-foreground hover:bg-muted')}
                  >
                    {unitName(unit)}
                  </button>
                ))}
              </span>
            ) : <span className="text-sm text-muted-foreground">{unitName(product.cf > 1 ? 'child' : soldUnit)}</span>}
            <span dir="ltr" className="flex items-center rounded-md border bg-background">
              <button type="button" aria-label={`${t('One less')}: ${name}`} disabled={chosen.quantity === 0} onClick={() => set(chosen.quantity - 1)} className={STEP}><Minus className="h-4 w-4" /></button>
              <Input
                type="number" min={0} max={most} autoFocus={isFirst} data-quantity="" aria-label={`${t('Comes back')}: ${name}`} value={chosen.quantity}
                onChange={(e) => set(Number(e.target.value))} onKeyDown={goOn}
                className={cn('min-h-9 w-12 rounded-none border-0 bg-transparent px-0 !text-center text-base font-semibold tabular-nums shadow-none', chosen.quantity === 0 && 'text-muted-foreground')}
              />
              <button type="button" aria-label={`${t('One more')}: ${name}`} disabled={chosen.quantity >= most} onClick={() => set(chosen.quantity + 1)} className={STEP}><Plus className="h-4 w-4" /></button>
            </span>
            <Button type="button" variant="ghost" className="min-h-9 px-2.5 text-primary hover:bg-muted hover:text-primary" disabled={base === product.left} aria-label={`${t('All of it')}: ${name}`} onClick={() => onChoose(product, { ...allOf(product), batch: chosen.batch })}>{t('All')}</Button>
          </div>
        )}
      </div>
      {which.length > 0 && (
        <div role="group" aria-label={t('Which expiry date is on it?')} className="flex flex-wrap items-center gap-2 ps-[1.875rem] pt-1.5 text-xs">
          <span className="text-muted-foreground">{t('Which expiry date is on it?')}</span>
          {which.map(({ batch, expiry }, index) => {
            const isIt = chosen.batch === batch || (chosen.batch === undefined && index === 0);
            return (
              <button
                key={batch} type="button" aria-pressed={isIt} onClick={() => onChoose(product, { ...chosen, batch })}
                className={cn('min-h-9 rounded-md border px-3 tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50', isIt ? 'border-primary bg-primary font-medium text-primary-foreground' : 'bg-background hover:bg-muted')}
              >
                <bdi>{formatExpiryMMYY(expiry)}</bdi>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

import { memo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Minus, Plus, X } from 'lucide-react';
import { cn, formatAmount, formatExpiryMMYY, unitLabel } from '@/lib/utils';
import { useCartStore, type CartItem } from '@/stores/cart.store';
import { Input } from '@/components/ui/input';
import { lineAmounts } from '../../../core/common/sale-math';
import type { Unit } from './selling';

interface CartLineProps {
  item: CartItem;
  index: number;
  mayDiscount: boolean;
  /** In a long cart the other lines take little room, so that more of them are seen. */
  isSmall: boolean;
  /** Shows the buttons of a small line. */
  onOpen: (index: number) => void;
  onQuantity: (index: number, quantity: number) => void;
  onUnit: (index: number, unit: Unit) => void;
  onRemove: (index: number) => void;
  /** Back to the search. */
  onLeave: () => void;
}

const SMALL = 'flex h-8 w-8 items-center justify-center rounded-md hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50';

/** One product in the cart. Everything about it can be changed in its place. */
export const CartLine = memo(function CartLine({ item, index, mayDiscount, isSmall, onOpen, onQuantity, onUnit, onRemove, onLeave }: CartLineProps) {
  const { t } = useTranslation();
  /** What stands in the box while somebody types in it, also nothing. */
  const [typed, setTyped] = useState<string | null>(null);
  const [isDiscounting, setIsDiscounting] = useState(false);
  const { quantity, unit_type, discount_percent, product_name: name } = item;
  const unitName = (unit: Unit) => unitLabel(unit === 'parent' ? item.parent_unit : item.child_unit);
  const net = formatAmount(lineAmounts(item.unit_price, quantity, discount_percent).net);
  const takeOut = <button type="button" aria-label={`${t('Take it out')}: ${name}`} onClick={() => onRemove(index)} className={cn(SMALL, '-me-1 shrink-0 text-muted-foreground hover:text-destructive')}><X className="h-4 w-4" /></button>;
  const whichBox = item.expiry && <span>{t('take the one that expires')} <bdi className="font-bold">{formatExpiryMMYY(item.expiry)}</bdi></span>;

  if (isSmall) {
    return (
      <div data-line={index} className="flex items-center border-b pe-2.5 last:border-b-0">
        <button
          type="button" aria-expanded={false} title={name} onClick={() => onOpen(index)}
          className="flex min-h-9 min-w-0 flex-1 flex-wrap items-baseline gap-x-2 rounded-sm py-1.5 ps-2.5 text-start text-[13px] hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/50"
        >
          <span className="w-4 shrink-0 text-end text-xs tabular-nums text-muted-foreground">{index + 1}</span>
          <span className="truncate-name min-w-0 flex-1">{name}</span>
          <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{quantity} {unitName(unit_type)}{discount_percent > 0 && <bdi> −{discount_percent}%</bdi>}</span>
          <span className="min-w-14 shrink-0 pe-1 text-end font-semibold tabular-nums">{net}</span>
          {whichBox && <span className="w-full ps-6 text-xs">{whichBox}</span>}
        </button>
        {takeOut}
      </div>
    );
  }

  return (
    <div data-line={index} className="border-b px-2.5 py-2 last:border-b-0">
      <div className="flex items-start gap-2">
        <span className="w-4 shrink-0 pt-0.5 text-end text-xs tabular-nums text-muted-foreground">{index + 1}</span>
        <span className="min-w-0 flex-1 text-sm font-medium leading-snug">{name}</span>
        <span className="shrink-0 text-end text-sm font-semibold tabular-nums">
          {net}
          {quantity > 1 && <span className="block text-[11px] font-normal leading-tight text-muted-foreground">× {formatAmount(item.unit_price)}</span>}
        </span>
        <span className="-mt-1">{takeOut}</span>
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 ps-6 text-xs">
        <span dir="ltr" className="flex items-center rounded-md border bg-background">
          <button type="button" aria-label={t('One less')} onClick={() => (quantity > 1 ? onQuantity(index, quantity - 1) : onRemove(index))} className={SMALL}><Minus className="h-3.5 w-3.5" /></button>
          <Input
            type="number" min={1} aria-label={`${t('Quantity')}: ${name}`} value={typed ?? quantity}
            onFocus={(e) => e.target.select()} onBlur={() => setTyped(null)}
            onChange={(e) => { setTyped(e.target.value); const wanted = Number(e.target.value); if (Number.isInteger(wanted) && wanted > 0) onQuantity(index, wanted); }}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === 'Escape') { e.preventDefault(); onLeave(); } }}
            className="h-8 w-11 rounded-none border-0 bg-transparent px-0 text-center text-sm font-semibold tabular-nums shadow-none"
          />
          <button type="button" aria-label={t('One more')} onClick={() => onQuantity(index, quantity + 1)} className={SMALL}><Plus className="h-3.5 w-3.5" /></button>
        </span>
        {item.prices ? (
          <span role="group" aria-label={t('Unit')} className="flex rounded-md border bg-background p-0.5">
            {(['parent', 'child'] as const).map((unit) => (
              <button
                key={unit} type="button" aria-pressed={unit_type === unit} onClick={() => onUnit(index, unit)}
                className={cn('h-7 max-w-24 truncate rounded px-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50', unit_type === unit ? 'bg-primary font-medium text-primary-foreground' : 'text-muted-foreground hover:bg-muted')}
              >
                {unitName(unit)}
              </button>
            ))}
          </span>
        ) : <span className="text-muted-foreground">{unitName(unit_type)}</span>}
        {mayDiscount && (isDiscounting ? (
          <label className="flex items-center gap-1">
            <span className="text-muted-foreground">{t('Discount')}</span>
            <Input
              type="number" min={0} max={100} autoFocus value={discount_percent || ''} onBlur={() => setIsDiscounting(false)}
              onChange={(e) => useCartStore.getState().updateDiscount(index, parseInt(e.target.value, 10) || 0)}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === 'Escape') { e.preventDefault(); onLeave(); } }}
              className="h-8 w-12 px-1 text-center tabular-nums"
            />%
          </label>
        ) : (
          <button
            type="button" onClick={() => setIsDiscounting(true)} aria-label={`${t('Discount')}: ${name}`}
            className={cn(SMALL, 'w-auto min-w-8 px-1.5 tabular-nums', discount_percent ? 'font-semibold text-amber-700 dark:text-amber-400' : 'text-muted-foreground')}
          >
            {discount_percent ? `−${discount_percent}%` : '%'}
          </button>
        ))}
        {whichBox}
      </div>
    </div>
  );
});

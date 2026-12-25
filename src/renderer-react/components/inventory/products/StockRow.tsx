import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import { Merge, Pencil, Trash2 } from 'lucide-react';
import type { StockListRow } from '@/api/types';
import { expiryTone, TONE_CLASS } from '@/lib/expiry-words';
import { cn, formatAmount, formatQuantity, unitLabel } from '@/lib/utils';
import { dayText, monthText } from '@/lib/when';
import { Button } from '@/components/ui/button';
import { isNoExpiry } from '../../../../core/common/expiry';

export const ROW = 56;
export const GRID = 'grid grid-cols-[2.5rem_minmax(0,1fr)_9rem_8rem_11rem_4.5rem_6.75rem] items-center gap-3 px-3';

export type RowAction = 'open' | 'edit' | 'merge' | 'delete';

interface StockRowProps {
  product: StockListRow;
  number: number;
  /** What a click does, or null if this user may do nothing with it. */
  click: 'open' | 'edit' | null;
  /** The list is sorted by the day on which the products were entered. */
  isByAge: boolean;
  canManage: boolean;
  canDelete: boolean;
  /** While products are chosen to be deleted: whether this one is. */
  chosen?: boolean;
  onDo: (product: StockListRow, action: RowAction) => void;
  onChoose: (product: StockListRow) => void;
}

/** A product with its price, what is left of it, and when the first of it expires. */
export const StockRow = memo(function StockRow({ product, number, click, isByAge, canManage, canDelete, chosen, onDo, onChoose }: StockRowProps) {
  const { t } = useTranslation();
  const { conversion_factor: cf, parent_unit, child_unit, next_expiry: expiry } = product;
  const stock = product.total_stock_base ?? 0;
  const choosing = chosen !== undefined;
  const isStuck = choosing && product.on_shelf > 0;
  const act = choosing ? () => onChoose(product) : click && (() => onDo(product, click));
  const about = [product.generic_name, product.category_name, isByAge && t('entered on {{day}}', { day: dayText(product.created_at) })].filter(Boolean).join(' · ');

  const actions = [
    ...(canManage ? [{ action: 'edit', name: t('Edit'), icon: Pencil }, { action: 'merge', name: t('Merge with another product'), icon: Merge }] as const : []),
    ...(canDelete ? [{ action: 'delete', name: t('Delete'), icon: Trash2 }] as const : []),
  ];

  return (
    <div
      className={cn(GRID, 'border-b text-sm last:border-b-0', act && !isStuck && 'cursor-pointer hover:bg-muted', chosen && 'bg-primary/10 hover:bg-primary/10', isStuck && 'opacity-50')}
      style={{ height: ROW }} onClick={isStuck ? undefined : act ?? undefined}
    >
      {choosing
        ? <input type="checkbox" className="h-5 w-5 accent-primary" aria-label={product.name} checked={chosen} disabled={isStuck} onClick={(e) => e.stopPropagation()} onChange={() => onChoose(product)} />
        : <span className="text-muted-foreground tabular-nums">{number}</span>}
      <span className="min-w-0">
        {act && !choosing
          ? <button type="button" className="line-clamp-2 rounded text-start font-semibold leading-tight focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" title={product.name}>{product.name}</button>
          : <span className="line-clamp-2 font-semibold leading-tight" title={product.name}>{product.name}</span>}
        {about && <span className="truncate-name block text-xs text-muted-foreground" title={about}>{about}</span>}
      </span>
      <span className="text-xs leading-tight text-muted-foreground">
        {cf > 1 ? t('1 {{pack}} = {{count}} {{unit}}', { pack: unitLabel(parent_unit), count: cf, unit: unitLabel(child_unit) }) : unitLabel(parent_unit)}
      </span>
      <span className="pe-5 text-end leading-tight tabular-nums">
        {product.selling_price ? (
          <>
            <span className="block font-semibold">{formatAmount(product.selling_price)}</span>
            {cf > 1 && !!product.selling_price_child && <span className="block text-xs text-muted-foreground">{t('{{unit}}: {{price}}', { unit: unitLabel(child_unit), price: formatAmount(product.selling_price_child) })}</span>}
          </>
        ) : stock > 0 ? <span className="font-medium text-amber-700 dark:text-amber-400">{t('No price')}</span> : '–'}
      </span>
      <span className={cn('leading-tight tabular-nums', stock <= 0 && 'font-medium text-destructive')}>
        {stock > 0 ? formatQuantity(stock, parent_unit, child_unit, cf) : product.on_shelf > 0 ? t('Nothing that can be sold') : t('Sold out')}
      </span>
      <span className={cn('tabular-nums', expiry && !isNoExpiry(expiry) && expiryTone(expiry) !== 'fine' && ['font-medium', TONE_CLASS[expiryTone(expiry)]])}>
        {expiry && !isNoExpiry(expiry) ? monthText(expiry) : '–'}
      </span>
      {!choosing && (canManage || canDelete) && (
        <span className="flex justify-end" onClick={(e) => e.stopPropagation()}>
          {actions.map(({ action, name, icon: Icon }) => (
            <Button key={action} variant="ghost" size="icon" className={cn('h-9 w-9', action === 'delete' && 'text-destructive hover:text-destructive')} title={name} aria-label={name} onClick={() => onDo(product, action)}><Icon className="h-4 w-4" /></Button>
          ))}
        </span>
      )}
    </div>
  );
});

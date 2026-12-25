import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import { Merge, MoreVertical, Pencil, Trash2 } from 'lucide-react';
import type { StockListRow } from '@/api/types';
import { expiryTone, TONE_CLASS } from '@/lib/expiry-words';
import { cn, formatAmount, formatQuantity, unitLabel } from '@/lib/utils';
import { monthText } from '@/lib/when';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { isNoExpiry } from '../../../../core/common/expiry';

export const ROW = 56;
export const GRID = 'grid grid-cols-[2.5rem_minmax(0,1fr)_8.5rem_12rem_5rem_2.25rem] items-center gap-3 px-3';

export type RowAction = 'open' | 'edit' | 'merge' | 'delete';

interface StockRowProps {
  product: StockListRow;
  number: number;
  /** What a click does, or null if this user may do nothing with it. */
  click: 'open' | 'edit' | null;
  canManage: boolean;
  canDelete: boolean;
  /** While products are chosen to be deleted: whether this one is. */
  chosen?: boolean;
  onDo: (product: StockListRow, action: RowAction) => void;
  onChoose: (product: StockListRow) => void;
}

/** A product with its price, what is left of it, and when the first of it expires. */
export const StockRow = memo(function StockRow({ product, number, click, canManage, canDelete, chosen, onDo, onChoose }: StockRowProps) {
  const { t } = useTranslation();
  const { conversion_factor: cf, parent_unit, child_unit, next_expiry: expiry } = product;
  const stock = product.total_stock_base ?? 0;
  const choosing = chosen !== undefined;
  const isStuck = choosing && product.on_shelf > 0;
  const act = choosing ? () => onChoose(product) : click && (() => onDo(product, click));
  const about = [product.generic_name, product.category_name].filter(Boolean).join(' · ');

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
        <span onClick={(e) => e.stopPropagation()}>
          <DropdownMenu>
            <DropdownMenuTrigger aria-label={t('More')} className="flex h-9 w-9 items-center justify-center rounded-md text-muted-foreground hover:bg-background hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <MoreVertical className="h-4 w-4" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {canManage && <DropdownMenuItem className="min-h-10 gap-2" onSelect={() => onDo(product, 'edit')}><Pencil className="h-4 w-4" />{t('Edit')}</DropdownMenuItem>}
              {canManage && <DropdownMenuItem className="min-h-10 gap-2" onSelect={() => onDo(product, 'merge')}><Merge className="h-4 w-4" />{t('Merge with another product')}</DropdownMenuItem>}
              {canDelete && <DropdownMenuItem className="min-h-10 gap-2 text-destructive focus:text-destructive" onSelect={() => onDo(product, 'delete')}><Trash2 className="h-4 w-4" />{t('Delete')}</DropdownMenuItem>}
            </DropdownMenuContent>
          </DropdownMenu>
        </span>
      )}
    </div>
  );
});

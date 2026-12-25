import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import { Info } from 'lucide-react';
import type { Product } from '@/api/types';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn, formatAmount, formatQuantity, unitLabel } from '@/lib/utils';
import type { Unit } from './selling';

/** How the product is used, for whoever explains it to the customer. */
export function HowToUse({ text }: { text: string }) {
  const { t } = useTranslation();
  return (
    <Tooltip delayDuration={200}>
      <TooltipTrigger asChild>
        <button type="button" aria-label={t('Usage Instructions')} className="shrink-0 self-stretch rounded px-1 text-muted-foreground hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50">
          <Info className="h-4 w-4" />
        </button>
      </TooltipTrigger>
      <TooltipContent side="top" collisionPadding={16} className="max-w-[280px] whitespace-pre-wrap text-xs leading-relaxed">
        <p className="mb-1 font-semibold">{t('Usage Instructions')}</p>
        <p>{text}</p>
      </TooltipContent>
    </Tooltip>
  );
}

interface ProductRowProps {
  product: Product;
  /** What the cart has of it, in small units. */
  taken: number;
  /** Enter puts it into the cart. */
  isChosen?: boolean;
  onAdd: (product: Product, unit?: Unit) => void;
}

/** A product on the shelf. Its name adds one as it is mostly sold, its prices add one box or one strip. */
export const ProductRow = memo(function ProductRow({ product, taken, isChosen, onAdd }: ProductRowProps) {
  const { t } = useTranslation();
  const { conversion_factor: cf, parent_unit, child_unit } = product;
  const stock = product.total_stock_base ?? 0;
  const quantity = (base: number) => formatQuantity(base, parent_unit, child_unit, cf);
  const usual: Unit = cf > 1 && (product.usual_unit === 'child' || stock < cf) ? 'child' : 'parent';
  const prices: Array<[Unit, number | undefined, string]> = [['parent', product.selling_price, parent_unit]];
  if (cf > 1) prices.push(['child', product.selling_price_child, child_unit]);

  return (
    <div data-row={product.id} className={cn('flex min-w-0 items-stretch gap-1 rounded-lg border bg-card p-1 shadow-sm', isChosen && 'border-primary ring-1 ring-primary')}>
      <button
        type="button" onClick={() => onAdd(product)}
        className="min-w-0 flex-1 rounded-md px-1.5 py-1 text-start hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
      >
        <span className="line-clamp-2 text-sm font-semibold leading-snug">{product.name}</span>
        <span className="mt-0.5 flex flex-wrap items-baseline gap-x-2 text-xs text-muted-foreground">
          {taken > 0
            ? <b className="text-success">{t('{{quantity}} in the cart', { quantity: quantity(taken) })}</b>
            : <span className={cn('tabular-nums', stock <= product.min_stock_level * cf && 'font-medium text-amber-700 dark:text-amber-400')}>{quantity(stock)}</span>}
          {product.generic_name && <span className="truncate-name min-w-0">{product.generic_name}</span>}
        </span>
      </button>
      {product.usage_instructions && <HowToUse text={product.usage_instructions} />}
      {prices.map(([unit, price, name]) => (
        <button
          key={unit} type="button" onClick={() => onAdd(product, unit)} disabled={unit === 'parent' && stock < cf}
          className={cn('flex w-[4.75rem] shrink-0 flex-col items-center justify-center rounded-md border px-1 leading-tight transition-colors hover:border-primary hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-45',
            unit === usual ? 'border-primary/40 bg-primary/5' : 'bg-background')}
        >
          <span className="text-sm font-bold tabular-nums">{price ? formatAmount(price) : '–'}</span>
          <span className="max-w-full truncate text-[11px] text-muted-foreground">{unitLabel(name)}</span>
        </button>
      ))}
    </div>
  );
});

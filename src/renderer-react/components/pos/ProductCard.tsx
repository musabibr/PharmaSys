import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, ClipboardPlus, Info, Package } from 'lucide-react';
import type { Product } from '@/api/types';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { formatQuantity, formatCurrency, unitLabel } from '@/lib/utils';
import { cn } from '@/lib/utils';

// ---------------------------------------------------------------------------
// Props
// ---------------------------------------------------------------------------

interface ProductCardProps {
  product: Product;
  /** Called with the product's id — not a pre-bound closure, so a stable
   *  parent handler (e.g. useCallback((id) => ...)) keeps memo() effective
   *  instead of every card getting a fresh onClick identity every render. */
  onSelect: (productId: number) => void;
  /** Whether it is on the list of what the shop needs; only shown when it is sold out. */
  isNeeded: boolean;
  /** Writes it on that list, or takes it off again. */
  onNeed: (product: Product) => void;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

type StockLevel = 'out' | 'low' | 'ok';

function getStockLevel(product: Product): StockLevel {
  const stock = product.total_stock_base ?? 0;
  if (stock === 0) return 'out';
  const lowThreshold = product.min_stock_level * product.conversion_factor;
  if (stock <= lowThreshold) return 'low';
  return 'ok';
}

/** Resolve the effective selling price (already resolved from FIFO batch by backend) */
function getPrice(product: Product, type: 'parent' | 'child'): number | null {
  if (type === 'parent') {
    return product.selling_price || null;
  }
  return product.selling_price_child || null;
}

// ---------------------------------------------------------------------------
// ProductCard
// ---------------------------------------------------------------------------

function ProductCardImpl({ product, onSelect, isNeeded, onNeed }: ProductCardProps) {
  const { t } = useTranslation();
  const stockLevel = getStockLevel(product);
  const isOutOfStock = stockLevel === 'out';

  const parentPrice = getPrice(product, 'parent');
  const childPrice = product.conversion_factor > 1 ? getPrice(product, 'child') : null;
  const hasUsageInstructions = !!product.usage_instructions;

  const handleClick = () => onSelect(product.id);

  return (
    <Card
      role={isOutOfStock ? undefined : 'button'}
      tabIndex={isOutOfStock ? undefined : 0}
      onClick={isOutOfStock ? undefined : handleClick}
      onKeyDown={(e) => {
        if (!isOutOfStock && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault();
          handleClick();
        }
      }}
      className={cn(
        'group select-none',
        isOutOfStock ? 'bg-muted/40' : 'cursor-pointer transition-[transform,box-shadow] duration-150 hover:scale-[0.97] hover:shadow-md'
      )}
    >
      <CardContent className="p-3">
        {/* Product name + usage info icon */}
        <div className="flex items-start gap-1">
          <p className={cn('min-w-0 flex-1 truncate text-sm font-semibold leading-tight', isOutOfStock && 'opacity-60')}>
            {product.name}
          </p>
          {hasUsageInstructions && (
            <Tooltip delayDuration={200}>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  className="mt-0.5 shrink-0 rounded p-0.5 text-muted-foreground/50 transition-colors hover:bg-accent hover:text-primary focus:outline-none focus:ring-1 focus:ring-ring"
                  onClick={(e) => {
                    e.stopPropagation();
                  }}
                >
                  <Info className="h-3.5 w-3.5" />
                </button>
              </TooltipTrigger>
              <TooltipContent
                side="top"
                collisionPadding={16}
                avoidCollisions
                className="max-w-[280px] whitespace-pre-wrap text-xs leading-relaxed"
              >
                <p className="mb-1 font-semibold">{t('Usage Instructions')}</p>
                <p>{product.usage_instructions}</p>
              </TooltipContent>
            </Tooltip>
          )}
        </div>

        {/* Generic name */}
        {product.generic_name && (
          <p className="mt-0.5 truncate text-xs text-muted-foreground">
            {product.generic_name}
          </p>
        )}

        {/* Price row */}
        <div className={cn('mt-2 flex items-baseline gap-2', isOutOfStock && 'opacity-50')}>
          {parentPrice ? (
            <span className="text-sm font-bold tabular-nums text-primary">
              {formatCurrency(parentPrice)}
            </span>
          ) : (
            <span className="text-xs text-muted-foreground/60">{t('No price')}</span>
          )}
          {childPrice && (
            <span className="text-[10px] tabular-nums text-muted-foreground">
              {unitLabel(product.child_unit)}: {formatCurrency(childPrice)}
            </span>
          )}
        </div>

        {/* Stock row */}
        <div className="mt-2 flex items-center justify-between gap-2">
          {!isOutOfStock && <div className="flex min-w-0 items-center gap-1 text-[11px] text-muted-foreground">
            <Package className="h-3 w-3 shrink-0" />
            <span className="truncate tabular-nums">
              {formatQuantity(
                product.total_stock_base ?? 0,
                product.parent_unit,
                product.child_unit,
                product.conversion_factor
              )}
            </span>
          </div>}

          {/* Stock badge */}
          {stockLevel === 'out' && (
            <Badge variant="destructive" className="shrink-0 px-1.5 py-0 text-[10px] leading-tight">
              {t('Out of Stock')}
            </Badge>
          )}
          {isOutOfStock && (
            <button
              type="button" aria-pressed={isNeeded} onClick={() => onNeed(product)}
              className={cn('flex h-7 min-w-0 items-center gap-1 rounded-md border px-2 text-[11px] font-medium', isNeeded ? 'border-success/50 text-success' : 'bg-background hover:bg-accent')}
            >
              {isNeeded ? <Check className="h-3.5 w-3.5 shrink-0" /> : <ClipboardPlus className="h-3.5 w-3.5 shrink-0" />}
              <span className="truncate">{isNeeded ? t('On the list') : t('Write on the list')}</span>
            </button>
          )}
          {stockLevel === 'low' && (
            <Badge variant="warning" className="shrink-0 px-1.5 py-0 text-[10px] leading-tight">
              {t('Low Stock')}
            </Badge>
          )}
          {stockLevel === 'ok' && (
            <span className="inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-500" />
          )}
        </div>
      </CardContent>
    </Card>
  );
}

// memo(): at a few thousand products, an unmemoised card re-renders (and
// re-subscribes to i18n, re-mounts its Radix Tooltip) on every parent
// render — including cart mutations that have nothing to do with this
// card. Effective only because onSelect is now a stable identity (see
// ProductCardProps) rather than a fresh per-card closure (audit G0).
export const ProductCard = memo(ProductCardImpl);

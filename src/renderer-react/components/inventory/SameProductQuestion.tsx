import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { useDebounce } from '@/hooks/useDebounce';
import { LIKENESS_LABELS } from '@/lib/labels';
import { cn, formatCurrency, formatQuantity } from '@/lib/utils';
import { sameProduct, stillAlike, type Finder, type SameProduct } from './look-alikes';

/** Long enough not to ask in the middle of a word. */
const PAUSE_MS = 400;

/** Whether the product that is being typed exists already. `finder`: null as long as nothing is to be asked. */
export function useSameProduct(finder: Finder | null, name: string, barcode = '') {
  const [others, setOthers] = useState<number[]>([]);
  const [isUrgent, setUrgent] = useState(false);
  const found = useMemo(() => finder && sameProduct(finder, { name, barcode }, others), [finder, name, barcode, others]);
  const typed = `${name}\n${barcode}`;
  const hasPaused = useDebounce(typed, PAUSE_MS) === typed;
  return {
    question: found && (hasPaused || isUrgent) ? found : null,
    isUrgent,
    /** It is another product than this one. */
    decline: (id: number) => { setOthers([...others, id]); setUrgent(false); },
    /** Before saving: is the question still open? Then it is put at once. */
    isOpen: () => { if (found) setUrgent(true); return !!found; },
    /** The products it was said not to be, although it looks like them. */
    declined: () => (finder ? stillAlike(finder, { name, barcode }, others) : []),
  };
}

/** "Is it this product?", so that nothing is entered twice. */
export function SameProductQuestion({ found: { product, reason }, isUrgent, onUse, onOther, onFix }: {
  found: SameProduct;
  /** Somebody wanted to go on without an answer. */
  isUrgent?: boolean;
  onUse: () => void;
  onOther: () => void;
  onFix?: () => void;
}) {
  const { t } = useTranslation();
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { if (isUrgent) box.current?.scrollIntoView({ block: 'center' }); }, [isUrgent]);
  const { parent_unit, child_unit, conversion_factor } = product;
  return (
    <div
      ref={box} role="group" aria-label={t('Is it this product?')}
      className={cn('space-y-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm', isUrgent && 'ring-2 ring-amber-500')}
    >
      <p className="font-medium">{t('Is it this product?')}{isUrgent && <span className="font-normal"> {t('Please answer this first.')}</span>}</p>
      <div>
        <p className="text-base font-semibold"><bdi>{product.name}</bdi></p>
        <p className="text-xs text-muted-foreground">
          <bdi>{product.total_stock_base ? formatQuantity(product.total_stock_base, parent_unit, child_unit, conversion_factor) : t('Sold out')}</bdi>
          {!!product.selling_price && <> · <bdi>{formatCurrency(product.selling_price)}</bdi></>}
        </p>
      </div>
      <p>{t(LIKENESS_LABELS[reason])}</p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" onClick={onUse}>{t('Yes, use this one')}</Button>
        {reason !== 'same' && <Button type="button" size="sm" variant="outline" onClick={onOther}>{t('No, it is another product')}</Button>}
        {onFix && <Button type="button" size="sm" variant="ghost" onClick={onFix}>{t('Correct what I typed')}</Button>}
      </div>
    </div>
  );
}

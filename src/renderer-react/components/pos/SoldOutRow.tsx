import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, ClipboardPlus, Hand } from 'lucide-react';
import type { Product } from '@/api/types';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ExpiryInput } from '@/components/ui/expiry-input';
import { QtyInput } from '@/components/ui/qty-input';
import { cn } from '@/lib/utils';

interface SoldOutRowProps {
  product: Product;
  /** It is on the list of what the shop needs. */
  isNeeded: boolean;
  onNeed: (product: Product) => void;
  /** So many small units are there after all. Fails with EXPIRY_NEEDED when the date on the box is needed. Only for whoever may do that. */
  onFound?: (product: Product, units: number, expiry?: string) => Promise<void>;
  /** What can be sold instead. */
  children?: React.ReactNode;
}

/** The records say that there is none. */
export function SoldOutRow({ product, isNeeded, onNeed, onFound, children }: SoldOutRowProps) {
  const { t } = useTranslation();
  const [isInHand, setIsInHand] = useState(false);

  return (
    <div data-row={product.id} className="min-w-0 space-y-2 rounded-lg border border-dashed bg-muted/40 p-2.5 sm:col-span-full">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="min-w-[10rem] flex-1">
          <span className="text-sm font-semibold leading-snug">{product.name}</span>
          {product.generic_name && <span className="truncate-name block text-xs text-muted-foreground">{product.generic_name}</span>}
        </div>
        <Badge variant="destructive" className="shrink-0">{t('Sold out')}</Badge>
        <Button type="button" variant="outline" size="sm" aria-pressed={isNeeded} onClick={() => onNeed(product)} className={cn('gap-1.5', isNeeded && 'border-success/50 text-success')}>
          {isNeeded ? <Check className="h-4 w-4" /> : <ClipboardPlus className="h-4 w-4" />}{isNeeded ? t('On the list') : t('Write on the list')}
        </Button>
        {onFound && !isInHand && <Button type="button" variant="outline" size="sm" className="gap-1.5" onClick={() => setIsInHand(true)}><Hand className="h-4 w-4" />{t('It is in my hand')}</Button>}
      </div>
      {onFound && isInHand && <InMyHand product={product} onFound={onFound} onClose={() => setIsInHand(false)} />}
      {children && <div className="space-y-1.5"><p className="text-xs font-medium text-muted-foreground">{t('Same active ingredient, in stock:')}</p><div className="grid gap-1.5 [grid-template-columns:repeat(auto-fill,minmax(min(100%,22rem),1fr))]">{children}</div></div>}
    </div>
  );
}

function InMyHand({ product, onFound, onClose }: Required<Pick<SoldOutRowProps, 'product' | 'onFound'>> & { onClose: () => void }) {
  const { t } = useTranslation();
  const [units, setUnits] = useState(product.conversion_factor);
  /** Null until it turns out that the date on the box is needed. */
  const [expiry, setExpiry] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  async function sell(e: React.FormEvent) {
    e.preventDefault();
    if (isSaving || units < 1) return;
    setIsSaving(true);
    try {
      await onFound(product, units, expiry || undefined);
      onClose();
    } catch (err) {
      const needsDate = (err as { code?: string }).code === 'EXPIRY_NEEDED' && expiry === null;
      if (needsDate) setExpiry('');
      setError(needsDate ? '' : (err as Error).message);
      setIsSaving(false);
    }
  }

  return (
    <form onSubmit={sell} onKeyDown={(e) => { if (e.key === 'Escape') onClose(); }} className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md bg-warning/10 p-2.5 text-sm">
      <span className="font-medium">{t('How many are there, with this one?')}</span>
      <QtyInput compact cf={product.conversion_factor} parentUnit={product.parent_unit} childUnit={product.child_unit} valueBase={units} onChangeBase={setUnits} />
      {expiry !== null && (
        <label className="flex items-center gap-1.5">{t('Expiry on the box')}<ExpiryInput value={expiry} onChange={setExpiry} className="w-24" /></label>
      )}
      <Button type="submit" size="sm" disabled={isSaving || units < 1}>{t('Sell it')}</Button>
      <Button type="button" size="sm" variant="ghost" onClick={onClose}>{t('Not now')}</Button>
      <p role={error ? 'alert' : undefined} className={cn('w-full text-xs', error ? 'text-destructive' : 'text-muted-foreground')}>
        {error || t('The stock is corrected, with your name.')}
      </p>
    </form>
  );
}

import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { AlertTriangle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { cn, formatCurrency } from '@/lib/utils';
import type { Totals } from './count';

interface Props {
  totals: Totals;
  /** The user may see what things cost. */
  showValue: boolean;
  onShowUncounted: () => void;
  onFinish: (adjust: boolean) => Promise<void>;
  onClose: () => void;
}

/** What a count found, and what becomes of it. */
export function FinishCountDialog({ totals, showValue, onShowUncounted, onFinish, onClose }: Props) {
  const { t } = useTranslation();
  const [adjust, setAdjust] = useState(true);
  const [busy, setBusy] = useState(false);
  const uncounted = totals.products - totals.counted;
  const differences = totals.shortages + totals.overages;

  const handleFinish = async () => {
    setBusy(true);
    try {
      await onFinish(adjust);
      toast.success(adjust && differences > 0 ? t('Count finished. The stock is now what you counted.') : t('Count finished'));
      onClose();
    } catch (err) {
      toast.error((err as Error).message);
      setBusy(false);
    }
  };

  const figure = (label: string, products: number, value: number, colour: string) => (
    <div className="flex-1 rounded-md border p-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={cn('text-lg font-semibold tabular-nums', products > 0 && colour)}>{products}</p>
      {showValue && value > 0 && <p className="text-xs text-muted-foreground">{formatCurrency(value)}</p>}
    </div>
  );

  const option = (value: boolean, label: string, hint: string) => (
    <label className={cn('flex cursor-pointer items-start gap-3 rounded-md border p-3 transition-colors', adjust === value ? 'border-primary bg-primary/5' : 'border-muted hover:border-muted-foreground/40')}>
      <input type="radio" name="count-result" checked={adjust === value} onChange={() => setAdjust(value)} className="mt-0.5 accent-primary" />
      <span>
        <span className="text-sm font-medium">{label}</span>
        <span className="mt-0.5 block text-xs text-muted-foreground">{hint}</span>
      </span>
    </label>
  );

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('Finish count')}</DialogTitle>
          <DialogDescription>
            {differences > 0 ? t('Check the differences once more before you finish: a finished count can\'t be changed.') : t('Everything you counted matches the stock.')}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="flex gap-3">
            {figure(t('Counted'), totals.counted, 0, '')}
            {figure(t('Shortages'), totals.shortages, totals.shortageValue, 'text-destructive')}
            {figure(t('Overages'), totals.overages, totals.overageValue, 'text-success')}
          </div>
          {uncounted > 0 && (
            <div className="flex items-start gap-2 rounded-md border border-warning/40 bg-warning/10 p-3 text-sm">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
              <p>
                {t('Products not counted: {{n}}. Their stock stays as it is.', { n: uncounted })}{' '}
                <button type="button" className="underline hover:no-underline" onClick={onShowUncounted}>{t('Show them')}</button>
              </p>
            </div>
          )}
          {differences > 0 && (
            <fieldset className="space-y-2">
              <legend className="sr-only">{t('Stock')}</legend>
              {option(true, t('Adjust the stock'), t('The products that differ get the stock you counted. Sales made since then stay deducted.'))}
              {option(false, t('Leave the stock as it is'), t('The count is only kept on record.'))}
            </fieldset>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>{t('Keep counting')}</Button>
          <Button onClick={handleFinish} disabled={busy}>{t('Finish count')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

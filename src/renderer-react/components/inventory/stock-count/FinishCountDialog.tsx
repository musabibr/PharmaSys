import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { AlertTriangle, Info } from 'lucide-react';
import type { CycleCountItem, FinishCount } from '@/api/types';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { cn, formatCurrency } from '@/lib/utils';
import { finishPlan, totalsOf, type RowFilter } from './count';

interface Props {
  items: CycleCountItem[];
  /** The user may see what things cost. */
  showValue: boolean;
  /** Back to the count, to these rows. */
  onShow: (rows: RowFilter) => void;
  onFinish: (how: FinishCount) => Promise<void>;
  onClose: () => void;
}

/** What a count found, and what becomes of it. */
export function FinishCountDialog({ items, showValue, onShow, onFinish, onClose }: Props) {
  const { t } = useTranslation();
  const [adjust, setAdjust] = useState(true);
  const [uncountedAre, setUncountedAre] = useState<'keep' | 'zero'>('keep');
  const [lookedEverywhere, setLookedEverywhere] = useState(false);
  const [busy, setBusy] = useState(false);

  const { settled, doubtful, uncounted, absent } = finishPlan(items);
  const { shortages, overages, shortageValue, overageValue } = totalsOf(settled);
  const counted = items.length - uncounted.length;
  const differs = shortages + overages > 0;
  // With most of the list still to do, someone has clicked on the wrong thing.
  const mostAreCounted = uncounted.length < counted;
  const toZero = adjust && uncountedAre === 'zero' && mostAreCounted && absent.length > 0;

  const handleFinish = async () => {
    setBusy(true);
    try {
      await onFinish({ adjust, uncounted: toZero ? 'zero' : 'keep', leave_out: doubtful.map((item) => item.id) });
      toast.success(!adjust ? t('Count finished')
        : doubtful.length > 0 ? t('Count finished. Entries left out: {{n}}. Their stock stays as it was.', { n: doubtful.length })
        : t('Count finished. The stock is now what you counted.'));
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

  const option = (name: string, checked: boolean, choose: () => void, label: string, hint: string, disabled = false) => (
    <label className={cn('flex flex-1 items-start gap-3 rounded-md border p-3 transition-colors', checked ? 'border-primary bg-primary/5' : 'border-muted',
      disabled ? 'opacity-60' : 'cursor-pointer hover:border-muted-foreground/40')}>
      <input type="radio" name={name} checked={checked} disabled={disabled} onChange={choose} className="mt-0.5 accent-primary" />
      <span>
        <span className="text-sm font-medium">{label}</span>
        <span className="mt-0.5 block text-xs text-muted-foreground">{hint}</span>
      </span>
    </label>
  );

  const show = (rows: RowFilter) => (
    <button type="button" className="underline hover:no-underline" onClick={() => onShow(rows)}>{t('Show them')}</button>
  );

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
      <DialogContent className="flex max-h-[90vh] max-w-2xl flex-col">
        <DialogHeader>
          <DialogTitle>{t('Finish count')}</DialogTitle>
          <DialogDescription>
            {t('If something turns out to be wrong later, open the count again: that takes back what it changed in stock.')}
          </DialogDescription>
        </DialogHeader>
        <div className="-mx-1 min-h-0 flex-1 space-y-4 overflow-y-auto px-1">
          <div className="flex gap-3">
            {figure(t('Counted'), counted, 0, '')}
            {figure(t('Shortages'), shortages, shortageValue, 'text-destructive')}
            {figure(t('Overages'), overages, overageValue, 'text-success')}
          </div>
          {!differs && doubtful.length === 0 && <p className="text-sm">{t('Everything you counted matches the stock.')}</p>}
          {doubtful.length > 0 && (
            <div className="flex items-start gap-2 rounded-md border border-warning/40 bg-warning/10 p-3 text-sm">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
              <p>{t('Entries that may be wrong: {{n}}. Look at them first, or their stock stays as it is.', { n: doubtful.length })} {show('check')}</p>
            </div>
          )}
          {adjust && overages > 0 && (
            <div className="flex items-start gap-2 rounded-md border p-3 text-sm">
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
              <p>{t('More was found than the system knows of. Has a delivery arrived whose invoice is not entered yet? Enter it before you finish, or it will be in stock twice.')} {show('overage')}</p>
            </div>
          )}
          {(differs || absent.length > 0) && (
            <fieldset className="flex gap-3">
              <legend className="mb-2 text-sm font-medium">{t('Stock')}</legend>
              {option('count-result', adjust, () => setAdjust(true), t('Adjust the stock'), t('The products that differ get the stock you counted. Sales made since then stay deducted.'))}
              {option('count-result', !adjust, () => setAdjust(false), t('Leave the stock as it is'), t('The count is only kept on record.'))}
            </fieldset>
          )}
          {adjust && uncounted.length > 0 && (
            <fieldset className="space-y-2">
              <legend className="mb-2 text-sm"><span className="font-medium">{t('Products not counted: {{n}}', { n: uncounted.length })}</span> {show('open')}</legend>
              <div className="flex gap-3">
                {option('count-rest', !toZero, () => setUncountedAre('keep'), t('Their stock stays as it is'), t('Choose this if you have not looked for them.'))}
                {absent.length > 0 && option('count-rest', toZero, () => setUncountedAre('zero'), t('They are not there: set them to 0'),
                  mostAreCounted ? t('What was sold or received during the count keeps its stock.') : t('Only possible when most of the list has been counted.'), !mostAreCounted)}
              </div>
              {toZero && (
                <label className="flex cursor-pointer items-start gap-3 rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm">
                  <input type="checkbox" className="mt-0.5 accent-destructive" checked={lookedEverywhere} onChange={(e) => setLookedEverywhere(e.target.checked)} />
                  {t('I have looked in every place. Products that will have no stock any more: {{n}}', { n: absent.length })}
                </label>
              )}
            </fieldset>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>{t('Keep counting')}</Button>
          <Button onClick={handleFinish} disabled={busy || (toZero && !lookedEverywhere)}>{t('Finish count')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

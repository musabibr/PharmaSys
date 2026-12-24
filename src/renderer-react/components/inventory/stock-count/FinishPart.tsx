import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { AlertTriangle, Check, Info } from 'lucide-react';
import { api } from '@/api';
import type { CycleCount, FinishCount } from '@/api/types';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import { finishPlan, totalsOf, type RowFilter } from './count';

interface Props {
  count: CycleCount;
  finish: (how: FinishCount) => Promise<void>;
  /** Ends it without a trace, when nothing was counted. */
  cancel: () => Promise<void>;
  onShow: (rows: RowFilter) => void;
  /** Back to the map. */
  onLeave: () => void;
  onOpenCount: (countId: number) => void;
}

/**
 * The ways out of a part of a full count, or of a walk along the shelves.
 * What was counted is booked at once; the rest stays on the map. A dialog only
 * comes up when there is something to look at or to decide.
 */
export function FinishPart({ count, finish, cancel, onShow, onLeave, onOpenCount }: Props) {
  const { t } = useTranslation();
  const [asking, setAsking] = useState<'finish' | 'stop' | null>(null);
  const [busy, setBusy] = useState(false);
  const isWalk = count.kind === 'walk';
  const items = count.items ?? [];
  const { settled, doubtful, uncounted } = finishPlan(items);
  const { shortages, overages } = totalsOf(settled);
  const counted = items.length - uncounted.length;

  const end = async (rest: 'keep' | 'missing') => {
    setBusy(true);
    try {
      if (counted === 0 && rest === 'keep') {
        await cancel();
      } else {
        await finish({ adjust: true, uncounted: rest, leave_out: doubtful.map((item) => item.id) });
        const undo = () => {
          api.cycleCounts.reopen(count.id).then(() => { onOpenCount(count.id); toast.success(t('Taken back')); }, (err: Error) => { toast.error(err.message); });
        };
        toast.success(
          [
            t('Saved. Products counted: {{n}}, differences: {{differences}}.', { n: counted - doubtful.length, differences: shortages + overages }),
            doubtful.length > 0 && t('To be counted again: {{n}}.', { n: doubtful.length }),
            rest === 'keep' && uncounted.length > 0 && !isWalk && t('The rest stays on the map.'),
          ].filter(Boolean).join(' '),
          { action: { label: t('Undo'), onClick: undo } }
        );
      }
      onLeave();
    } catch (err) {
      toast.error((err as Error).message);
      setBusy(false);
    }
  };

  const handleClick = (how: 'finish' | 'stop') => {
    const undecided = uncounted.length > 0 && counted > 0 && (how === 'finish' || isWalk);
    if (doubtful.length > 0 || overages > 0 || undecided || (how === 'finish' && counted === 0)) setAsking(how);
    else end('keep');
  };

  const figure = (label: string, products: number, colour = '') => (
    <div className="flex-1 rounded-md border p-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={cn('text-lg font-semibold tabular-nums', products > 0 && colour)}>{products}</p>
    </div>
  );
  const show = (rows: RowFilter) => (
    <button type="button" className="underline hover:no-underline" onClick={() => { setAsking(null); onShow(rows); }}>{t('Show them')}</button>
  );

  return (
    <>
      <Button variant={isWalk ? 'default' : 'outline'} disabled={busy} onClick={() => handleClick('stop')}>{t('Stop here for today')}</Button>
      {!isWalk && <Button disabled={busy} onClick={() => handleClick('finish')}><Check className="me-2 h-4 w-4" />{t('Finish this part')}</Button>}
      {asking && (
        <Dialog open onOpenChange={(open) => { if (!open && !busy) setAsking(null); }}>
          <DialogContent className="flex max-h-[90vh] max-w-2xl flex-col">
            <DialogHeader>
              <DialogTitle>{asking === 'finish' ? t('Finish this part') : t('Stop here for today')}</DialogTitle>
              <DialogDescription>{t('The stock is corrected by what you have counted. You can take that back afterwards.')}</DialogDescription>
            </DialogHeader>
            <div className="-mx-1 min-h-0 flex-1 space-y-4 overflow-y-auto px-1">
              <div className="flex gap-3">
                {figure(t('Counted'), counted)}
                {figure(t('Less than in the system'), shortages, 'text-destructive')}
                {figure(t('More than in the system'), overages, 'text-success')}
              </div>
              {doubtful.length > 0 && (
                <div className="flex items-start gap-2 rounded-md border border-warning/40 bg-warning/10 p-3 text-sm">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
                  <p>{t('Entries that may be wrong: {{n}}. Look at them first, or they have to be counted again.', { n: doubtful.length })} {show('check')}</p>
                </div>
              )}
              {overages > 0 && (
                <div className="flex items-start gap-2 rounded-md border p-3 text-sm">
                  <Info className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                  <p>{t('More was found than the system knows of. Has a delivery arrived whose invoice is not entered yet? Enter it before you finish, or it will be in stock twice.')} {show('overage')}</p>
                </div>
              )}
              {uncounted.length > 0 && (asking === 'finish' || isWalk) && (
                <div className="rounded-md border border-warning/40 bg-warning/10 p-3 text-sm">
                  <p className="font-medium">
                    {isWalk ? t('Products without a number: {{n}}. They stay on the map.', { n: uncounted.length }) : t('Products not counted: {{n}}', { n: uncounted.length })} {show('open')}
                  </p>
                  {!isWalk && <p className="mt-1">{t('Are they not on the shelf, or have you not got to them yet?')}</p>}
                </div>
              )}
            </div>
            <DialogFooter className="flex-wrap gap-y-2">
              <Button variant="outline" onClick={() => setAsking(null)} disabled={busy}>{t('Keep counting')}</Button>
              {asking === 'finish' && uncounted.length > 0 ? (
                <>
                  <Button variant="outline" onClick={() => end('keep')} disabled={busy}>{t('Not counted yet: stop here for today')}</Button>
                  <Button onClick={() => end('missing')} disabled={busy}>{t('I looked, they are not on the shelf')}</Button>
                </>
              ) : <Button onClick={() => end('keep')} disabled={busy}>{asking === 'finish' ? t('Finish this part') : t('Stop here for today')}</Button>}
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}

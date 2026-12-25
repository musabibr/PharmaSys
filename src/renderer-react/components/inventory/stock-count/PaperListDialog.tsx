import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { DateField } from '@/components/ui/date-field';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { isolated } from '@/lib/utils';
import { addDaysISO, nowLocal, PAPER_LIST_DAYS, readTypedTime, todayLocalISO } from '../../../../core/common/dates';

/** Asks when the numbers on a paper list were counted, before any of them is typed in. */
export function PaperListDialog({ onStart, onClose }: { onStart: (at: string) => void; onClose: () => void }) {
  const { t } = useTranslation();
  const today = todayLocalISO();
  const [day, setDay] = useState(today);
  const [dayIsValid, setDayIsValid] = useState(true);
  const [typed, setTyped] = useState('');
  const read = readTypedTime(typed);
  const time = read?.time ?? '';
  const at = `${day} ${time}`;
  const isFuture = !!time && at > nowLocal();
  /** Offered only if it can be: not a time that is still to come. */
  const later = read?.orLater && `${day} ${read.orLater}` <= nowLocal() ? read.orLater : null;

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-w-md">
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); onStart(at); }}>
          <DialogHeader>
            <DialogTitle>{t('Enter a paper list')}</DialogTitle>
            <DialogDescription>
              {t('When were the shelves counted? What was sold or received since then is taken into account. If counting took hours, enter the list in parts, each with its own time.')}
            </DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="paper-day">{t('Date')}</Label>
              <DateField id="paper-day" value={day} onChange={setDay} onValidityChange={setDayIsValid} min={addDaysISO(today, -PAPER_LIST_DAYS)} max={today} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="paper-time">{t('Time')}</Label>
              <Input id="paper-time" autoFocus autoComplete="off" placeholder="14:30" value={typed} aria-invalid={!!typed.trim() && !read} onChange={(e) => setTyped(e.target.value)} />
            </div>
          </div>
          {typed.trim() && !read && <p role="alert" className="text-sm text-destructive">{t('Type the time like this: 14:30')}</p>}
          {read && !isFuture && (
            <div className="flex min-h-9 flex-wrap items-center gap-2 text-sm">
              <span>{t('Counted at {{time}}', { time: isolated(time) })}</span>
              {later && <Button type="button" variant="outline" size="sm" className="h-9" onClick={() => setTyped(later)}>{t('No, at {{time}}', { time: isolated(later) })}</Button>}
            </div>
          )}
          {isFuture && <p className="text-sm text-destructive">{t('The time of counting cannot be in the future.')}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>{t('Cancel')}</Button>
            <Button type="submit" disabled={!day || !dayIsValid || !time || isFuture}>{t('Start entering')}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

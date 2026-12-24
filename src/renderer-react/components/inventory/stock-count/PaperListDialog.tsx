import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { DateField } from '@/components/ui/date-field';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { addDaysISO, nowLocal, PAPER_LIST_DAYS, todayLocalISO } from '../../../../core/common/dates';

/** Asks when the numbers on a paper list were counted, before any of them is typed in. */
export function PaperListDialog({ onStart, onClose }: { onStart: (at: string) => void; onClose: () => void }) {
  const { t } = useTranslation();
  const today = todayLocalISO();
  const [day, setDay] = useState(today);
  const [dayIsValid, setDayIsValid] = useState(true);
  const [time, setTime] = useState('');
  const at = `${day} ${time}`;
  const isFuture = !!time && at > nowLocal();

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
              <Input id="paper-time" type="time" autoFocus value={time} onChange={(e) => setTime(e.target.value)} />
            </div>
          </div>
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

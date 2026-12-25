import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { api } from '@/api';
import type { ClockDoubt } from '@/api/types';
import { useConnectionStatus } from '@/hooks/useConnectionStatus';
import { useLiveRefresh } from '@/hooks/useLiveRefresh';
import { useIsAdmin } from '@/hooks/usePermission';
import { useStable } from '@/hooks/useStable';
import { dayText, timeText } from '@/lib/when';
import { useAuthStore } from '@/stores/auth.store';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';

const AGAIN_MS = 5_000;

/**
 * Covers everything while the date of the main computer and the last sale can't
 * both be right (see ClockService). It goes away by itself once the clock is set.
 */
export function WrongClock() {
  const { t } = useTranslation();
  const isAdmin = useIsAdmin();
  const logout = useAuthStore((s) => s.logout);
  const { mode } = useConnectionStatus();
  const [doubt, setDoubt] = useState<ClockDoubt | null>(null);

  const look = useStable(() => { api.connection?.getClockDoubt().then(setDoubt).catch(() => {}); });
  useEffect(look, [look]);
  useLiveRefresh(look, 60, !doubt);
  useEffect(() => {
    if (!doubt) return;
    const timer = setInterval(look, AGAIN_MS);
    return () => clearInterval(timer);
  }, [doubt, look]);

  if (!doubt) return null;

  const act = (work: () => Promise<unknown>) => { work().then(look, (err: Error) => toast.error(err.message)); };
  const date = (label: string, iso: string, wrong: boolean) => (
    <p className="text-sm text-muted-foreground">{label}<b className={`block text-xl tabular-nums ${wrong ? 'text-destructive' : 'text-foreground'}`}><bdi>{dayText(iso)}</bdi> <bdi className="text-base font-normal">{timeText(iso)}</bdi></b></p>
  );
  return (
    <Dialog open>
      <DialogContent className="sm:max-w-lg [&>button:last-child]:hidden">
        <DialogHeader>
          <DialogTitle>{t('Is this the right day?')}</DialogTitle>
          <DialogDescription>{t('After a power cut, the clock of a computer can start again years ago. With a wrong date, expired medicine could be sold, and sales would be missing in the reports.')}</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-4">
          {date(t('The main computer says'), doubt.now, true)}
          {date(t('The last sale was on'), doubt.last_sale, false)}
        </div>
        <p className="text-sm">{t('Set the date in Windows on the main computer. As soon as it is right, PharmaSys goes on by itself.')}</p>
        <DialogFooter className="gap-2 sm:justify-start">
          {mode !== 'client' && <Button onClick={() => act(api.connection.openClock)}>{t('Open the clock settings')}</Button>}
          {isAdmin
            ? <Button variant="outline" onClick={() => act(api.connection.confirmClock)}>{t('The date is right')}</Button>
            : <span className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">{t('If the date is right, an administrator has to confirm it.')}<Button variant="outline" onClick={() => void logout()}>{t('Logout')}</Button></span>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

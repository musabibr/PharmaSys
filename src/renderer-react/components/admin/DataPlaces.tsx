import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { HardDrive, Loader2, Monitor, Usb } from 'lucide-react';
import { api } from '@/api';
import type { CopyHere, CopyPlaces } from '@/api/types';
import { useConnectionStatus } from '@/hooks/useConnectionStatus';
import { useStable } from '@/hooks/useStable';
import { cn, isolated } from '@/lib/utils';
import { whenText } from '@/lib/when';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useConfirm } from '@/components/ui/confirm-dialog';

const AGAIN_MS = 30_000;
/** A computer makes a new copy every few minutes, a person once a week. */
const DAYS = { computer: 2, stick: 7 };

const isOld = (at: string, days: number) => Date.now() - new Date(at.replace(' ', 'T')).getTime() > days * 86_400_000;

function Place({ icon, name, note, state, good, children }: { icon: ReactNode; name: string; note?: string; state: string; good: boolean; children?: ReactNode }) {
  return (
    <li className="flex min-h-14 flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2">
      {icon}
      <span className="min-w-0 flex-1 basis-40"><bdi className="font-medium">{name}</bdi>{note && <span className="text-sm text-muted-foreground"> · {note}</span>}</span>
      <Badge variant="outline" className={cn('font-medium', good ? 'border-emerald-600/40 text-emerald-700 dark:text-emerald-400' : 'border-amber-600/50 bg-amber-500/10 text-amber-800 dark:text-amber-300')}>{state}</Badge>
      {children}
    </li>
  );
}

/** Which computers and disks have the data of the shop, and how fresh it is there. */
export function DataPlaces() {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const { mode } = useConnectionStatus();
  const [places, setPlaces] = useState<CopyPlaces>();
  const [here, setHere] = useState<CopyHere | null>(null);
  const [busy, setBusy] = useState(false);

  const look = useStable(() => {
    void Promise.all([api.copies.getPlaces(), api.copies.getHere()]).then(([all, own]) => { setPlaces(all); setHere(own); }, () => { /* the next time */ });
  });
  useEffect(() => {
    look();
    const timer = setInterval(look, AGAIN_MS);
    return () => clearInterval(timer);
  }, [look]);

  async function act(work: () => Promise<string | void>) {
    setBusy(true);
    try {
      const done = await work();
      if (done) toast.success(done);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
      look();
    }
  }

  const keep = () => act(async () => {
    const { problem } = await api.copies.keepHere();
    if (problem) throw new Error(problem);
    return t('This computer has a copy now, and gets a new one every 10 minutes.');
  });
  const refresh = () => act(async () => {
    const now = await api.copies.refreshHere();
    if (now?.problem) throw new Error(now.problem);
  });
  const toStick = () => act(async () => {
    const { saved, sameDisk } = await api.copies.saveOutside();
    if (!saved) return;
    if (sameDisk) toast.warning(t('Saved, but on the same disk as the program. If this disk breaks, the copy is gone too. Choose the USB stick.'), { duration: 12_000 });
    else return t('The copy is saved. Keep it outside the shop, for example at home.');
  });
  const stop = async (id: string, name: string) => {
    const isHere = id === here?.id;
    if (!await confirm({
      title: t('No more copies on {{name}}?', { name: isolated(name) }),
      description: isHere ? t('The copies on this computer are deleted.') : t('It gets no new ones. Those that it has stay on it.'),
      confirmLabel: t('Switch off'), destructive: true,
    })) return;
    await act(async () => { await (isHere ? api.copies.stopHere(id) : api.copies.remove(id)); });
  };

  if (!places) return <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />;

  const icon = (Icon: typeof Monitor) => <Icon className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden />;
  const from = (at: string | null | undefined) => (at ? t('Copy from {{when}}', { when: isolated(whenText(at)) }) : t('No copy yet'));
  return (
    <section className="space-y-3">
      <div>
        <h2 className="text-base font-semibold">{t('Where your data is')}</h2>
        <p className="text-sm text-muted-foreground">{t('If the main computer breaks or is stolen, everything on it is gone. A copy somewhere else saves the shop.')}</p>
      </div>
      <ul className="divide-y rounded-lg border">
        <Place icon={icon(Monitor)} name={places.main} note={t('Main computer')} state={t('In use')} good />
        {places.keepers.map(({ id, name, last }) => {
          const at = id === here?.id ? here.from : last;
          return (
            <Place key={id} icon={icon(HardDrive)} name={name} note={id === here?.id ? t('This computer') : undefined} state={from(at)} good={at !== null && !isOld(at, DAYS.computer)}>
              {id === here?.id && <Button size="sm" variant="outline" disabled={busy} onClick={refresh}>{busy && <Loader2 className="me-1.5 h-4 w-4 animate-spin" />}{t('Copy now')}</Button>}
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => void stop(id, name)}>{t('Switch off')}</Button>
            </Place>
          );
        })}
        <Place icon={icon(Usb)} name={t('USB stick or another disk')} state={from(places.outside?.at)} good={places.outside !== null && !isOld(places.outside.at, DAYS.stick)}>
          {mode !== 'client' && <Button size="sm" disabled={busy} onClick={toStick}>{busy && <Loader2 className="me-1.5 h-4 w-4 animate-spin" />}{t('Copy now')}</Button>}
        </Place>
      </ul>
      {here?.problem && <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">{here.problem}</p>}
      {mode === 'client' && !places.keepers.some(({ id }) => id === here?.id) && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg bg-muted px-3 py-2.5">
          <p className="min-w-0 flex-1 basis-72 text-sm">{t('This computer can keep a copy too. It fetches a new one every 10 minutes, whoever works on it. If the main computer breaks, you go on from it here.')}</p>
          <Button disabled={busy} onClick={keep}>{busy && <Loader2 className="me-1.5 h-4 w-4 animate-spin" />}{t('Keep a copy on this computer')}</Button>
        </div>
      )}
      {mode === 'server' && places.keepers.length === 0 && (
        <p className="rounded-lg bg-muted px-3 py-2.5 text-sm">{t('Another computer can keep a copy by itself: log in there as an administrator, open Settings → Backup, and press "Keep a copy on this computer".')}</p>
      )}
    </section>
  );
}

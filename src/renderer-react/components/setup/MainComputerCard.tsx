import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CheckCircle2, Loader2, Monitor, ShieldAlert } from 'lucide-react';
import { toast } from 'sonner';
import { api } from '@/api';
import type { ConnectedDevice } from '@/api/types';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

interface Status { reachable: boolean; autostart: boolean | null }

/** On the main computer: who is connected, and whether the others can always reach it. */
export function MainComputerCard() {
  const { t } = useTranslation();
  const [devices, setDevices] = useState<ConnectedDevice[]>();
  const [status, setStatus] = useState<Status>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const look = () => api.connection.getDevices().then(setDevices, () => setDevices([]));
    void look();
    api.device.getMainStatus().then(setStatus, () => { /* the list is useful without it */ });
    const timer = setInterval(look, 5000);
    return () => clearInterval(timer);
  }, []);

  async function change(work: () => Promise<Partial<Status>>) {
    setBusy(true);
    try {
      const now = await work();
      setStatus((before) => before && { ...before, ...now });
      if (now.reachable === false) toast.error(t('Still blocked. Windows may ask for the password of its administrator.'));
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('This is the main computer')}</CardTitle>
        <CardDescription>{t('The others can only work while it is switched on and PharmaSys is open.')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {status && (status.reachable ? (
          <p className="flex items-center gap-2 text-sm"><CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />{t('Windows lets the other computers in')}</p>
        ) : (
          <div className="flex flex-wrap items-center gap-3 rounded-lg border border-amber-500/50 bg-amber-500/10 p-3 text-sm" role="alert">
            <ShieldAlert className="h-4 w-4 shrink-0 text-amber-600" />
            <span className="min-w-0 flex-1">{t('The Windows firewall blocks the other computers. Press "Allow", then "Yes" when Windows asks.')}</span>
            <Button type="button" size="sm" disabled={busy} onClick={() => change(async () => ({ reachable: await api.device.makeReachable() }))}>
              {busy && <Loader2 className="me-1.5 h-4 w-4 animate-spin" />}{t('Allow')}
            </Button>
          </div>
        ))}
        {status && status.autostart !== null && (
          <label className="flex w-fit cursor-pointer items-center gap-2 text-sm">
            <input type="checkbox" className="h-4 w-4 accent-primary" checked={status.autostart} disabled={busy}
              onChange={(e) => { const on = e.target.checked; void change(async () => ({ autostart: await api.device.setAutostart(on) })); }} />
            {t('Open PharmaSys when Windows starts')}
          </label>
        )}

        <div className="space-y-2">
          <h3 className="text-sm font-medium">{t('Connected now')}</h3>
          {!devices ? <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
            : devices.length === 0 ? <p className="text-sm text-muted-foreground">{t('No other computer is logged in')}</p>
              : (
                <ul className="divide-y rounded-lg border">
                  {devices.map((device) => (
                    <li key={`${device.name} ${device.address} ${device.since}`} className="flex items-center gap-3 p-2.5 text-sm">
                      <Monitor className="h-4 w-4 shrink-0 text-muted-foreground" />
                      <span className="min-w-0 flex-1 truncate font-medium"><bdi>{device.name}</bdi></span>
                      <span className="text-muted-foreground"><bdi>{device.user}</bdi></span>
                      <code className="font-mono text-xs text-muted-foreground">{device.address}</code>
                    </li>
                  ))}
                </ul>
              )}
        </div>
      </CardContent>
    </Card>
  );
}

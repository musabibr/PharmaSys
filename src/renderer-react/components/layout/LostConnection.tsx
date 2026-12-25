import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Loader2, WifiOff } from 'lucide-react';
import { ServerList, useSaveDevice } from '@/components/setup/device-connection';
import { api } from '@/api';
import { TakeOver } from './TakeOver';
import type { DiscoveredServer, LostReason } from '@/api/types';

const SEARCH_EVERY_MS = 8_000;

/** Main computers on the network that aren't ours. The bridge follows our own by itself (preload-rest.js). */
function useOthers(on: boolean): DiscoveredServer[] {
  const [others, setOthers] = useState<DiscoveredServer[]>([]);
  useEffect(() => {
    if (!on) return;
    let closed = false;
    let timer: ReturnType<typeof setTimeout>;
    const search = async () => {
      const [{ serverId }, found] = await Promise.all([api.device.getConfig(), api.discovery.scan()]);
      if (!closed) setOthers(found.filter(({ id }) => id !== serverId || !serverId));
    };
    const loop = () => void search().catch(() => {}).then(() => { if (!closed) timer = setTimeout(loop, SEARCH_EVERY_MS); });
    loop();
    return () => { closed = true; clearTimeout(timer); };
  }, [on]);
  return on ? others : [];
}

/** Why the main computer can't be used, what to do, and that nothing is lost. */
export function LostConnection({ reason }: { reason: LostReason | null }) {
  const { t } = useTranslation();
  const outdated = reason === 'server-old' || reason === 'client-old';
  const others = useOthers(!outdated);
  const { saving, save } = useSaveDevice();

  const title = {
    'silent': t('The main computer does not answer'),
    'another': t('A different main computer answers'),
    'server-old': t('The main computer has an older version of PharmaSys'),
    'client-old': t('This computer has an older version of PharmaSys'),
  }[reason ?? 'silent'];

  return (
    <div className="space-y-4 text-start">
      <h2 id="connection-lost" className="flex items-center gap-2 text-xl font-bold [text-wrap:balance]">
        <WifiOff className="h-6 w-6 shrink-0 text-destructive" />{title}
      </h2>
      {outdated ? (
        <p>{reason === 'server-old'
          ? t('Update the main computer to the version of this one. Until then they cannot work together.')
          : t('Update this computer to the version of the main computer. Until then they cannot work together.')}</p>
      ) : (
        <>
          {reason === 'another'
            ? <p>{t('Another computer has the address of your main computer now. Yours is being searched for.')}</p>
            : (
              <ol className="list-decimal space-y-2 ps-5">
                <li>{t('Is the main computer switched on, and is PharmaSys open on it?')}</li>
                <li>{t('Are both computers on the same network? Check the cable or the Wi-Fi.')}</li>
              </ol>
            )}
          <p className="flex items-center gap-2 text-sm font-medium">
            <Loader2 className="h-4 w-4 shrink-0 animate-spin text-primary" />
            {t('You do not have to do anything here: this page goes on by itself as soon as it answers.')}
          </p>
        </>
      )}
      <p className="rounded-md bg-muted px-3 py-2 text-sm">
        {t('Nothing is lost or saved twice. If you were just saving something, it goes on by itself.')}
      </p>
      {!outdated && <TakeOver />}
      {others.length > 0 && (
        <div className="space-y-2 border-t pt-3">
          <p className="text-sm">{t('Was the main computer replaced? Then choose the new one. It must have the data of your shop:')}</p>
          <ServerList servers={others} disabled={saving} onPick={(address) => void save('client', address)} />
        </div>
      )}
    </div>
  );
}

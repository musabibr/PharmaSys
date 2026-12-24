import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Loader2, Monitor, Search, Server, Wifi } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { api } from '@/api';
import type { DeviceConfig, DeviceMode } from '@/api/types';
import { MainComputerCard } from './MainComputerCard';
import { NO_ADDRESS, ServerAddressFields, ServerList, typedAddress, useSaveDevice, useServerSearch } from './device-connection';

const MODES = [
  { value: 'standalone', icon: Monitor, name: 'Standalone', about: 'Single device with local database. No network required.' },
  { value: 'server', icon: Server, name: 'Server', about: 'Main device with local database. Other devices connect to this one over LAN.' },
  { value: 'client', icon: Wifi, name: 'Client', about: 'Connects to a server device over LAN. No local database.' },
] as const;

function Section({ title, about, inDialog, children }: { title: string; about: string; inDialog: boolean; children: ReactNode }) {
  if (inDialog) {
    return (
      <section className="space-y-3 border-t pt-4">
        <h3 className="text-sm font-medium">{title}</h3>
        {children}
      </section>
    );
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        <CardDescription>{about}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">{children}</CardContent>
    </Card>
  );
}

function Value({ name, value }: { name: string; value: ReactNode }) {
  return (
    <div className="flex items-center justify-between rounded-lg bg-muted/50 p-2.5">
      <span className="text-sm">{name}</span>
      <code className="rounded bg-background px-2 py-0.5 font-mono text-sm">{value}</code>
    </div>
  );
}

/** What this device is: alone, the server, or a client of it. On the admin page and in a dialog of the login page. */
export function DeviceSetupForm({ inDialog = false, onSaved }: { inDialog?: boolean; onSaved?: () => void }) {
  const { t } = useTranslation();
  const [config, setConfig] = useState<DeviceConfig | null>(null);
  const [failed, setFailed] = useState(false);
  const [mode, setMode] = useState<DeviceMode>('standalone');
  const [address, setAddress] = useState(NO_ADDRESS);
  const { servers, searching, search } = useServerSearch();
  const { saving, save } = useSaveDevice();

  useEffect(() => {
    let closed = false;
    api.device.getConfig().then((saved) => {
      if (closed) return;
      setConfig(saved);
      setMode(saved.mode);
      setAddress({ host: saved.serverHost, port: String(saved.serverPort) });
    }).catch(() => {
      if (closed) return;
      setFailed(true);
      toast.error(t('Failed to load device configuration'));
    });
    return () => { closed = true; };
  }, [t]);

  async function handleSearch() {
    try {
      if ((await search()).length === 0) toast.info(t('No servers found on your network'));
    } catch {
      toast.error(t('Discovery not available'));
    }
  }

  async function handleSave() {
    if (!(await save(mode, address))) return;
    toast.success(t('Device configuration saved.'));
    onSaved?.();
  }

  if (!config && !failed) {
    return (
      <div className="flex items-center justify-center p-8">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  const modes = MODES.map(({ value, icon: Icon, name, about }) => (
    <label
      key={value}
      className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 transition-colors ${
        mode === value ? 'border-primary bg-primary/5' : 'hover:bg-muted/50'
      }`}
    >
      <input type="radio" name="deviceMode" value={value} checked={mode === value} onChange={() => setMode(value)} className="mt-1" />
      <div className="flex-1">
        <div className="flex items-center gap-2 text-sm font-medium">
          <Icon className="h-4 w-4" />
          {t(name)}
          {value === 'standalone' && <Badge variant="secondary">{t('Default')}</Badge>}
        </div>
        <p className="mt-0.5 text-xs text-muted-foreground">{t(about)}</p>
      </div>
    </label>
  ));
  const lanIp = config?.lanIp ?? '';
  const addresses = config?.allLanIps ?? [];
  const { port } = typedAddress(address); // the server uses the saved one too

  return (
    <div className={inDialog ? 'space-y-4' : 'space-y-6'}>
      {inDialog ? <div className="space-y-3">{modes}</div> : (
        <Section title={t('Device Mode')} about={t('Choose how this device operates in your pharmacy network')} inDialog={false}>
          {modes}
        </Section>
      )}

      {!inDialog && mode === 'server' && config?.mode === 'server' && <MainComputerCard />}

      {mode === 'server' && (
        <Section title={t('Server Information')} about={t('Client devices should connect to one of these IP addresses')} inDialog={inDialog}>
          {addresses.length === 0 ? <Value name={t('LAN IP Address')} value={lanIp || '...'} /> : (
            <div className="space-y-2">
              <span className="text-xs text-muted-foreground">{t('Available IP Addresses')}</span>
              {addresses.map(({ address: ip, name }) => (
                <div key={ip} className="flex items-center justify-between rounded-lg bg-muted/50 p-2.5">
                  <div className="flex items-center gap-2">
                    <code className="rounded bg-background px-2 py-0.5 font-mono text-sm font-semibold">{ip}</code>
                    <span className="text-xs text-muted-foreground">({name})</span>
                  </div>
                  {ip === lanIp && <Badge>{t('Recommended')}</Badge>}
                </div>
              ))}
            </div>
          )}
          <Value name={t('Port')} value={port} />
          <p className="text-sm text-muted-foreground">
            {t('Client devices should connect to')}{' '}
            <code className="font-mono text-foreground">{lanIp}:{port}</code>
          </p>
        </Section>
      )}

      {mode === 'client' && (
        <Section title={t('Server Connection')} about={t('Enter the IP address and port of the server device')} inDialog={inDialog}>
          <Button type="button" variant="outline" onClick={handleSearch} disabled={searching} className="w-full">
            {searching ? <Loader2 className="me-2 h-4 w-4 animate-spin" /> : <Search className="me-2 h-4 w-4" />}
            {searching ? t('Searching for PharmaSys servers on your network...') : t('Scan for Servers')}
          </Button>
          {servers && servers.length > 0 && <ServerList servers={servers} onPick={setAddress} />}
          <ServerAddressFields address={address} onChange={setAddress} />
        </Section>
      )}

      <div className="flex justify-end">
        <Button onClick={handleSave} disabled={saving}>
          {saving && <Loader2 className="me-2 h-4 w-4 animate-spin" />}
          {t('Save')}
        </Button>
      </div>
    </div>
  );
}

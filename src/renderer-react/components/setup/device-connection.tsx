import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { CheckCircle2, Loader2, RefreshCw, Wifi, XCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { api } from '@/api';
import type { DeviceMode, DiscoveredServer } from '@/api/types';

const DEFAULT_PORT = 3001;

/** Where the server is, as typed. */
export interface ServerAddress {
  host: string;
  port: string;
}

export const NO_ADDRESS: ServerAddress = { host: '', port: String(DEFAULT_PORT) };

/** The address that was typed; without a port, the usual one. */
export const typedAddress = ({ host, port }: ServerAddress) => ({ host: host.trim(), port: Number(port) || DEFAULT_PORT });

/** Looks for servers on the network. `servers` is null until a search has ended. */
export function useServerSearch() {
  const [servers, setServers] = useState<DiscoveredServer[] | null>(null);
  const [searching, setSearching] = useState(false);

  async function search(): Promise<DiscoveredServer[]> {
    setSearching(true);
    setServers(null);
    try {
      const found = await api.discovery.scan();
      setServers(found);
      return found;
    } finally {
      setSearching(false);
    }
  }
  return { servers, searching, search };
}

/** Saves what this device is. If that changes anything, the app opens its window anew. */
export function useSaveDevice() {
  const { t } = useTranslation();
  const [saving, setSaving] = useState(false);

  /** Returns false, after telling the user why, if it could not be saved. */
  async function save(mode: DeviceMode, address: ServerAddress = NO_ADDRESS): Promise<boolean> {
    const { host, port } = typedAddress(address);
    if (mode === 'client' && !host) {
      toast.error(t('Server IP address is required for client mode'));
      return false;
    }
    setSaving(true);
    try {
      await api.device.saveConfig({ mode, serverHost: host, serverPort: port });
      return true;
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('Failed to save configuration'));
      return false;
    } finally {
      setSaving(false);
    }
  }
  return { saving, save };
}

export function ServerList({ servers, disabled, onPick }: {
  servers: DiscoveredServer[];
  disabled?: boolean;
  onPick: (address: ServerAddress) => void;
}) {
  return (
    <div className="space-y-1.5">
      {servers.map(({ ip, port, name }) => (
        <button
          key={`${ip}:${port}`}
          type="button"
          disabled={disabled}
          onClick={() => onPick({ host: ip, port: String(port) })}
          className="flex w-full items-center gap-3 rounded-lg border border-border px-3 py-1.5 text-start transition-colors hover:border-primary hover:bg-primary/5 disabled:opacity-50"
        >
          <Wifi className="h-4 w-4 shrink-0 text-emerald-500" />
          <div className="flex-1">
            <p className="text-sm font-medium">{name}</p>
            <p className="text-xs text-muted-foreground">{ip}:{port}</p>
          </div>
        </button>
      ))}
    </div>
  );
}

/** The address of the server, with a button that tries it. */
export function ServerAddressFields({ address, onChange }: {
  address: ServerAddress;
  onChange: (address: ServerAddress) => void;
}) {
  const { t } = useTranslation();
  const [testing, setTesting] = useState(false);
  const [test, setTest] = useState<{ url: string; ok: boolean } | null>(null);
  const { host, port } = typedAddress(address);
  const url = `http://${host}:${port}/health`;
  const result = test?.url === url ? test : null; // not that of an address typed before

  async function tryAddress() {
    setTesting(true);
    setTest(null);
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
      const ok = (await res.json()).status === 'ok';
      setTest({ url, ok });
      if (ok) toast.success(t('Connection successful'));
      else toast.error(t('Server responded but status is not ok'));
    } catch {
      setTest({ url, ok: false });
      toast.error(t('Cannot connect to server'));
    } finally {
      setTesting(false);
    }
  }

  return (
    <>
      <div className="grid grid-cols-3 gap-3">
        <div className="col-span-2 space-y-1.5">
          <Label htmlFor="server-host">{t('Server IP Address')}</Label>
          <Input
            id="server-host"
            placeholder="192.168.1.100"
            value={address.host}
            onChange={(e) => onChange({ ...address, host: e.target.value })}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="server-port">{t('Port')}</Label>
          <Input
            id="server-port"
            type="number"
            min={1}
            max={65535}
            placeholder={String(DEFAULT_PORT)}
            value={address.port}
            onChange={(e) => onChange({ ...address, port: e.target.value })}
          />
        </div>
      </div>

      <div className="flex items-center gap-3">
        <Button type="button" variant="outline" size="sm" onClick={tryAddress} disabled={testing || !host}>
          {testing ? <Loader2 className="me-2 h-4 w-4 animate-spin" /> : <RefreshCw className="me-2 h-4 w-4" />}
          {t('Test Connection')}
        </Button>
        {result && (result.ok ? (
          <span className="flex items-center gap-1 text-sm text-green-600">
            <CheckCircle2 className="h-4 w-4" />
            {t('Connected')}
          </span>
        ) : (
          <span className="flex items-center gap-1 text-sm text-destructive">
            <XCircle className="h-4 w-4" />
            {t('Connection failed')}
          </span>
        ))}
      </div>
    </>
  );
}

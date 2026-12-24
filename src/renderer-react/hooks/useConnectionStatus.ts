import { useState, useEffect } from 'react';
import { api } from '@/api';
import type { DeviceMode } from '@/api/types';

export interface ConnectionStatus {
  /** Current device mode (null while loading) */
  mode: DeviceMode | null;
  /** LAN IP of this device (server mode) */
  lanIp: string;
  /** Server URL (client mode) */
  serverUrl: string;
  /** Whether the client can reach the server */
  connected: boolean;
}

/** What this device is, and on a client whether the server answers. */
export function useConnectionStatus(): ConnectionStatus {
  const [device, setDevice] = useState<Omit<ConnectionStatus, 'connected'>>({ mode: null, lanIp: '', serverUrl: '' });
  const [connected, setConnected] = useState(true);

  useEffect(() => {
    if (!api?.device?.getConfig) {
      setDevice((d) => ({ ...d, mode: 'standalone' }));
      return;
    }
    api.device.getConfig()
      .then(({ mode, lanIp, serverHost, serverPort }) => setDevice({
        mode,
        lanIp: lanIp || '',
        serverUrl: mode === 'client' && serverHost ? `http://${serverHost}:${serverPort || 3001}` : '',
      }))
      .catch(() => setDevice((d) => ({ ...d, mode: 'standalone' })));
  }, []);

  useEffect(() => api?.connection?.onChange(setConnected), []);

  return { ...device, connected };
}

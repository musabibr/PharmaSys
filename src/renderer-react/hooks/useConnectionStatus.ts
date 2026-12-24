import { useState, useEffect } from 'react';
import { api } from '@/api';
import type { DeviceMode, LostReason } from '@/api/types';

export interface ConnectionStatus {
  /** Current device mode (null while loading) */
  mode: DeviceMode | null;
  /** LAN IP of this device (server mode) */
  lanIp: string;
  /** Server URL (client mode) */
  serverUrl: string;
  /** Whether the client can reach the server */
  connected: boolean;
  /** Why it can't */
  reason: LostReason | null;
}

/** What this device is, and on a client whether the server answers. */
export function useConnectionStatus(): ConnectionStatus {
  const [device, setDevice] = useState<Omit<ConnectionStatus, 'connected' | 'reason'>>({ mode: null, lanIp: '', serverUrl: '' });
  const [{ connected, reason }, setConnection] = useState<Pick<ConnectionStatus, 'connected' | 'reason'>>({ connected: true, reason: null });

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
  }, [connected]); // the main device may be back at another address

  useEffect(() => api?.connection?.onChange((isConnected, why) => setConnection({ connected: isConnected, reason: why })), []);

  return { ...device, connected, reason };
}

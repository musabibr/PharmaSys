import { useState, useEffect, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { Loader2, WifiOff, Search, Wifi } from 'lucide-react';
import { useConnectionStatus } from '@/hooks/useConnectionStatus';
import { api } from '@/api';
import type { DiscoveredServer } from '@/api/types';

/**
 * Covers the screens of a client while the server doesn't answer, so nobody
 * goes on with old numbers. The bridge keeps trying, and what was being saved
 * carries on when the server is back (see preload-rest.js).
 *
 * Also scans the LAN for the server. If it moved to a new IP (e.g., WiFi
 * change), the user can click "Reconnect" to update the saved config and reload
 * with the new address.
 */
export function ConnectionOverlay() {
  const { t } = useTranslation();
  const { mode, connected } = useConnectionStatus();

  const [scanning, setScanning] = useState(false);
  const [scanDone, setScanDone] = useState(false);
  const [foundServer, setFoundServer] = useState<DiscoveredServer | null>(null);
  const [reconnecting, setReconnecting] = useState(false);

  const runScan = useCallback(async () => {
    if (!api?.discovery?.scan) return;
    setScanning(true);
    setScanDone(false);
    setFoundServer(null);
    try {
      const servers = await api.discovery.scan();
      if (servers.length > 0) {
        setFoundServer(servers[0]);
      }
    } catch {
      // Discovery not available
    } finally {
      setScanning(false);
      setScanDone(true);
    }
  }, []);

  // Auto-scan when overlay first appears (disconnected)
  useEffect(() => {
    if (mode === 'client' && !connected && !scanning && !scanDone) {
      runScan();
    }
  }, [mode, connected, scanning, scanDone, runScan]);

  // Reset scan state when reconnected
  useEffect(() => {
    if (connected) {
      setScanDone(false);
      setFoundServer(null);
    }
  }, [connected]);

  const handleReconnect = async (server: DiscoveredServer) => {
    setReconnecting(true);
    try {
      await api.device.saveConfig({
        mode: 'client',
        serverHost: server.ip,
        serverPort: server.port,
      });
      // Window will be recreated by main process with the new server URL
    } catch {
      setReconnecting(false);
    }
  };

  // Don't render anything if not in client mode or if connected
  if (mode !== 'client' || connected) return null;

  return (
    // Above every dialog. A hiccup of a second or two isn't worth a word.
    <div role="alertdialog" aria-labelledby="connection-lost" className="pointer-events-auto fixed inset-0 z-[100] flex items-center justify-center bg-background/80 fill-mode-backwards delay-1000 backdrop-blur-sm animate-in fade-in">
      <div className="flex w-full max-w-md flex-col items-center gap-4 rounded-lg border bg-card p-8 text-center shadow-lg">
        <WifiOff className="h-12 w-12 text-destructive" />
        <h2 id="connection-lost" className="text-lg font-semibold">{t('The main device does not answer')}</h2>
        <p className="flex items-center gap-2 text-sm font-medium">
          <Loader2 className="h-4 w-4 animate-spin text-primary" />
          {t('Trying again until it is back…')}
        </p>
        <p className="text-sm text-muted-foreground">
          {t('Is the main device on, and PharmaSys open on it? Is the network cable or Wi-Fi connected?')}
        </p>
        <p className="rounded-md bg-muted px-3 py-2 text-sm">
          {t('Nothing is lost or saved twice. If you were just saving something, it goes on by itself.')}
        </p>

        {/* Auto-discovery results */}
        {scanning && (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
            {t('Searching for server on the network...')}
          </div>
        )}

        {!scanning && foundServer && (
          <div className="w-full rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-4">
            <div className="flex items-center gap-3 text-start">
              <Wifi className="h-5 w-5 shrink-0 text-emerald-500" />
              <div className="flex-1">
                <p className="text-sm font-medium">{t('Server found at a new address')}</p>
                <p className="text-sm text-muted-foreground">
                  {foundServer.name} — {foundServer.ip}:{foundServer.port}
                </p>
              </div>
            </div>
            <Button
              className="mt-3 w-full"
              onClick={() => handleReconnect(foundServer)}
              disabled={reconnecting}
            >
              {reconnecting ? (
                <Loader2 className="me-2 h-4 w-4 animate-spin" />
              ) : (
                <Wifi className="me-2 h-4 w-4" />
              )}
              {t('Reconnect')}
            </Button>
          </div>
        )}

        {!scanning && scanDone && !foundServer && (
          <Button variant="outline" onClick={runScan}>
            <Search className="me-2 h-4 w-4" />
            {t('Find Server')}
          </Button>
        )}
      </div>
    </div>
  );
}

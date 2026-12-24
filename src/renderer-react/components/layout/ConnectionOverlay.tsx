import { useConnectionStatus } from '@/hooks/useConnectionStatus';
import { LostConnection } from './LostConnection';

/**
 * Covers the screens of a client while the server doesn't answer, so nobody
 * goes on with old numbers. The bridge keeps trying, and what was being saved
 * carries on when the server is back (see preload-rest.js).
 */
export function ConnectionOverlay() {
  const { mode, connected, reason } = useConnectionStatus();
  if (mode !== 'client' || connected) return null;

  return (
    // Above every dialog. A hiccup of a second or two isn't worth a word.
    <div role="alertdialog" aria-labelledby="connection-lost" className="pointer-events-auto fixed inset-0 z-[100] flex items-center justify-center bg-background/80 fill-mode-backwards delay-1000 backdrop-blur-sm animate-in fade-in">
      <div className="w-full max-w-md rounded-lg border bg-card p-6 shadow-lg">
        <LostConnection reason={reason} />
      </div>
    </div>
  );
}

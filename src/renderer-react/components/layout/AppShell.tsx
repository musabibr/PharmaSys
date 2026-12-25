import { Suspense, useState } from 'react';
import { Outlet } from 'react-router-dom';
import { Sidebar } from './Sidebar';
import { Header } from './Header';
import { PageBoundary } from './PageBoundary';
import { ChangePasswordDialog } from './ChangePasswordDialog';
import { ConnectionOverlay } from './ConnectionOverlay';
import { WrongClock } from './WrongClock';
import { useClockCheck } from '@/hooks/useClockCheck';
import { useIdleLock } from '@/hooks/useIdleLock';
import { useLiveUpdates } from '@/hooks/useLiveUpdates';
import { useKeyboardShortcuts } from '@/hooks/useKeyboardShortcuts';

/** Shows up only if a page takes noticeably long. */
function PageLoading() {
  return (
    <div className="flex h-64 items-center justify-center fill-mode-backwards delay-300 animate-in fade-in">
      <div className="h-6 w-6 animate-spin rounded-full border-2 border-primary border-t-transparent" />
    </div>
  );
}

/** App shell — sidebar + header + page content outlet. */
export function AppShell() {
  useKeyboardShortcuts();
  useIdleLock();
  useClockCheck();
  useLiveUpdates();
  const [changePasswordOpen, setChangePasswordOpen] = useState(false);

  return (
    <div className="flex h-screen overflow-hidden bg-background">
      <Sidebar />
      <div className="flex flex-1 flex-col overflow-hidden">
        <Header onChangePassword={() => setChangePasswordOpen(true)} />
        <main className="flex-1 overflow-auto p-density">
          <PageBoundary>
            <Suspense fallback={<PageLoading />}>
              <Outlet />
            </Suspense>
          </PageBoundary>
        </main>
      </div>
      <ChangePasswordDialog
        open={changePasswordOpen}
        onOpenChange={setChangePasswordOpen}
      />
      <WrongClock />
      <ConnectionOverlay />
    </div>
  );
}

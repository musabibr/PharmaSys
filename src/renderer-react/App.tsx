import { useState, useEffect } from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { DirectionProvider } from '@radix-ui/react-direction';
import { Toaster, toast } from 'sonner';
import { TooltipProvider } from '@/components/ui/tooltip';
import { ConfirmProvider } from '@/components/ui/confirm-dialog';
import { PromptProvider } from '@/components/ui/prompt-dialog';
import { api } from '@/api';
import { useAuthStore } from '@/stores/auth.store';
import { useUiStore } from '@/stores/ui.store';
import { useSettingsStore } from '@/stores/settings.store';
import { useShiftStore } from '@/stores/shift.store';
import { TourProvider } from '@/tours/TourProvider';
import { LoginPage } from '@/components/auth/LoginPage';
import { SessionLock } from '@/components/auth/SessionLock';
import { DeviceSetupWizard } from '@/components/setup/DeviceSetupWizard';
import { hasWindowBar } from '@/components/layout/WindowBar';
import { AppShell } from '@/components/layout/AppShell';
import { useMenu } from '@/components/layout/Sidebar';
import { usePermission } from '@/hooks/usePermission';
import { ProtectedRoute } from '@/components/layout/ProtectedRoute';
import { inPractice } from '@/lib/practice';
import { showLanguageOfShop } from '@/lib/language';
import {
  AuditPage, BulkPriceUpdatePage, CashExchangesPage, CashFlowPage, ComputersPage, DashboardPage, ExpensesPage,
  InventoryPage, POSPage, ProductProfilePage, ProfitPage, PurchasesPage, QuickStockEntryPage, SettingsPage,
  ShiftsPage, StockLedgerPage, TransactionsPage, UsersPage, loadAllPages,
} from '@/pages';

/** Root app component — handles initialization, theme, and routing. */
export function App() {
  const { t, i18n } = useTranslation();
  // One field at a time: whatever this component subscribes to renders the whole app again.
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const isLoading = useAuthStore((s) => s.isLoading);
  const locked = useAuthStore((s) => s.locked);
  const checkSession = useAuthStore((s) => s.checkSession);
  const theme = useUiStore((s) => s.theme);
  const loadSettings = useSettingsStore((s) => s.loadSettings);
  const settingsLoaded = useSettingsStore((s) => s.isLoaded);
  const storedLanguage = useSettingsStore((s) => s.settings['language'] || 'en');
  const loadCurrentShift = useShiftStore((s) => s.loadCurrentShift);

  // The first start asks what this device is for
  const [deviceChosen, setDeviceChosen] = useState<boolean | null>(null);

  useEffect(() => {
    if (api?.device?.getConfig) {
      api.device.getConfig()
        .then((config) => setDeviceChosen(config.chosen || config.mode !== 'standalone'))
        .catch(() => setDeviceChosen(false));
    } else {
      setDeviceChosen(false);
    }
  }, []);

  // Apply theme class to <html>
  useEffect(() => {
    const root = document.documentElement;
    root.classList.remove('dark', 'light');
    root.classList.add(theme);
  }, [theme]);

  // Apply density mode to <html> — auto-detects viewport on 768p screens
  const density = useUiStore((s) => s.density);
  useEffect(() => {
    const apply = () => {
      let resolved: 'comfort' | 'compact' = density as 'comfort' | 'compact';
      if (density === 'auto') {
        resolved = window.innerHeight <= 800 ? 'compact' : 'comfort';
      }
      document.documentElement.dataset.density = resolved;
    };
    apply();
    if (density === 'auto') {
      window.addEventListener('resize', apply);
      return () => window.removeEventListener('resize', apply);
    }
  }, [density]);

  // Initialize on mount
  useEffect(() => {
    checkSession();
    void loadAllPages(); // most of them while the password is being typed
  }, [checkSession]);

  // Load settings + shift when authenticated
  useEffect(() => {
    if (isAuthenticated) {
      loadSettings();
      loadCurrentShift();
    }
  }, [isAuthenticated, loadSettings, loadCurrentShift]);

  // Sync language from settings — reacts to actual stored value changes
  useEffect(() => {
    if (settingsLoaded && storedLanguage) {
      showLanguageOfShop(storedLanguage);
    }
  }, [settingsLoaded, storedLanguage]);

  // It is said after the login, once the language of the shop is known, to those who look after the expenses: at the till it covered the cart.
  const [written, setWritten] = useState(0);
  const seesExpenses = usePermission('finance.expenses.view');
  useEffect(() => {
    if (!isAuthenticated || !settingsLoaded || written === 0) return;
    if (seesExpenses) toast.info(i18n.t('Regular expenses written down by themselves: {{count}}', { count: written }), { duration: 6000 });
    setWritten(0);
  }, [isAuthenticated, settingsLoaded, written, seesExpenses, i18n]);

  // Notify main process that renderer is ready + listen for startup generation results
  useEffect(() => {
    if (api?.notifyReady) {
      api.notifyReady();
    }
    if (api?.onStartupRecurringGenerated) {
      api.onStartupRecurringGenerated(({ count }) => {
        if (count > 0) {
          setWritten(count);
        }
      });
    }
  }, [i18n]);

  // Session expiry listener
  useEffect(() => {
    if (!api?.auth?.onSessionExpired) return;
    const stop = api.auth.onSessionExpired(() => useAuthStore.getState().endSession('expired'));
    return () => { stop(); };
  }, []);

  // Radix UI needs an explicit DirectionProvider — without it, all Radix
  // components (ScrollArea, Select, Popover…) default to "ltr" regardless
  // of the HTML dir attribute.
  const dir = i18n.dir();

  // Which screen: also wait for the settings after a login, so pages get the
  // real default_markup_percent and not the fallback.
  let screen: JSX.Element;
  if (isLoading || deviceChosen === null || (isAuthenticated && !settingsLoaded)) {
    screen = (
      <div className="flex h-screen items-center justify-center">
        <div className="flex flex-col items-center gap-3">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-primary border-t-transparent" />
          <p className="text-sm text-muted-foreground">{t('Loading...')}</p>
        </div>
      </div>
    );
  } else if (!deviceChosen) {
    screen = <DeviceSetupWizard />;
  } else if (!isAuthenticated) {
    screen = <LoginPage />;
  } else {
    screen = (
      <ConfirmProvider>
        <PromptProvider>
          <TourProvider>
            <TooltipProvider delayDuration={300}>
              <Pages />
            </TooltipProvider>
          </TourProvider>
        </PromptProvider>
      </ConfirmProvider>
    );
  }

  return (
    <DirectionProvider dir={dir}>
      {screen}
      {locked && <SessionLock />}
      <Toaster
        position={dir === 'rtl' ? 'top-left' : 'top-right'}
        dir={dir}
        richColors
        closeButton
        offset={hasWindowBar || inPractice() ? 16 + (hasWindowBar ? 32 : 0) + (inPractice() ? 44 : 0) : undefined}
        toastOptions={{ duration: 4000, className: 'text-sm', closeButtonAriaLabel: t('Close') }}
      />
    </DirectionProvider>
  );
}

/** The dashboard, or the first page of those who may not see it. */
function HomePage() {
  const { t } = useTranslation();
  const firstPage = useMenu()[0]?.path;
  if (firstPage === '/') return <DashboardPage />;
  if (firstPage) return <Navigate to={firstPage} replace />;
  return (
    <p className="py-20 text-center text-muted-foreground">
      {t('Your account has no access to any page yet. Ask an administrator.')}
    </p>
  );
}

/** Everything behind the login. */
function Pages() {
  return (
    <Routes>
      <Route element={<AppShell />}>
        <Route path="/" element={<HomePage />} />

        <Route path="/pos" element={<ProtectedRoute page="/pos"><POSPage /></ProtectedRoute>} />
        <Route path="/inventory" element={<ProtectedRoute page="/inventory"><InventoryPage /></ProtectedRoute>} />
        <Route path="/transactions" element={<ProtectedRoute page="/transactions"><TransactionsPage /></ProtectedRoute>} />
        <Route path="/expenses" element={<ProtectedRoute page="/expenses"><ExpensesPage /></ProtectedRoute>} />
        <Route path="/cash-exchanges" element={<ProtectedRoute page="/cash-exchanges"><CashExchangesPage /></ProtectedRoute>} />
        <Route path="/purchases" element={<ProtectedRoute page="/purchases"><PurchasesPage /></ProtectedRoute>} />
        <Route path="/shifts" element={<ProtectedRoute page="/shifts"><ShiftsPage /></ProtectedRoute>} />
        <Route path="/profit" element={<ProtectedRoute page="/profit"><ProfitPage /></ProtectedRoute>} />
        <Route path="/cash-flow" element={<ProtectedRoute page="/cash-flow"><CashFlowPage /></ProtectedRoute>} />
        <Route path="/stock-ledger" element={<ProtectedRoute page="/stock-ledger"><StockLedgerPage /></ProtectedRoute>} />
        <Route path="/users" element={<ProtectedRoute page="/users"><UsersPage /></ProtectedRoute>} />
        <Route path="/audit" element={<ProtectedRoute page="/audit"><AuditPage /></ProtectedRoute>} />
        <Route path="/device-setup" element={<ProtectedRoute page="/device-setup"><ComputersPage /></ProtectedRoute>} />
        <Route path="/settings" element={<ProtectedRoute page="/settings"><SettingsPage /></ProtectedRoute>} />

        {/* Opened from a page of the menu */}
        <Route path="/inventory/quick-entry" element={<ProtectedRoute permission="inventory.products.bulk_import"><QuickStockEntryPage /></ProtectedRoute>} />
        <Route path="/inventory/price-update" element={<ProtectedRoute permission="inventory.batches.manage"><BulkPriceUpdatePage /></ProtectedRoute>} />
        <Route path="/inventory/product/:productId" element={<ProtectedRoute permission="inventory.valuation"><ProductProfilePage /></ProtectedRoute>} />

        {/* An address from before */}
        <Route path="/profit-loss" element={<Navigate to="/profit" replace />} />

        {/* Catch-all */}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}

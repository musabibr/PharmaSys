import { useState, useEffect, lazy, Suspense } from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { DirectionProvider } from '@radix-ui/react-direction';
import { Toaster, toast } from 'sonner';
import { TooltipProvider } from '@/components/ui/tooltip';
import { ConfirmProvider } from '@/components/ui/confirm-dialog';
import { PromptProvider } from '@/components/ui/prompt-dialog';
import { useAuthStore } from '@/stores/auth.store';
import { useUiStore } from '@/stores/ui.store';
import { useSettingsStore } from '@/stores/settings.store';
import { useShiftStore } from '@/stores/shift.store';
import { TourProvider } from '@/tours/TourProvider';
import { LoginPage } from '@/components/auth/LoginPage';
import { SessionLock } from '@/components/auth/SessionLock';
import { DeviceSetupWizard } from '@/components/setup/DeviceSetupWizard';
import { AppShell } from '@/components/layout/AppShell';
import { useFirstPage } from '@/components/layout/Sidebar';
import { ProtectedRoute } from '@/components/layout/ProtectedRoute';
import { INVENTORY_PAGE } from '@/lib/permissions';
import { DashboardPage } from '@/components/dashboard/DashboardPage';
import { POSPage } from '@/components/pos/POSPage';
import { InventoryPage } from '@/components/inventory/InventoryPage';
import { QuickStockEntryPage } from '@/components/inventory/QuickStockEntryPage';
import { BulkPriceUpdatePage } from '@/components/inventory/BulkPriceUpdatePage';
import { TransactionsPage } from '@/components/finance/TransactionsPage';
import { ExpensesPage } from '@/components/finance/ExpensesPage';
import { CashExchangesPage } from '@/components/finance/CashExchangesPage';
import { ShiftsPage } from '@/components/finance/ShiftsPage';
import { AuditPage } from '@/components/admin/AuditPage';
import { SettingsPage } from '@/components/admin/SettingsPage';
import { UsersPage } from '@/components/admin/UsersPage';
import { DeviceSetupPage } from '@/components/admin/DeviceSetupPage';
import PurchasesPage from '@/components/purchases/PurchasesPage';

// Lazy-load report pages (Recharts is ~200KB — defer until user navigates to reports)
const CashFlowPage = lazy(() => import('@/components/reports/CashFlowPage').then(m => ({ default: m.CashFlowPage })));
const ProfitLossPage = lazy(() => import('@/components/reports/ProfitLossPage').then(m => ({ default: m.ProfitLossPage })));
const StockLedgerPage = lazy(() => import('@/components/reports/StockLedgerPage').then(m => ({ default: m.StockLedgerPage })));
const ProductProfilePage = lazy(() => import('@/components/inventory/ProductProfilePage').then(m => ({ default: m.ProductProfilePage })));

function LazyFallback() {
  return (
    <div className="flex h-64 items-center justify-center">
      <div className="h-6 w-6 animate-spin rounded-full border-2 border-primary border-t-transparent" />
    </div>
  );
}

/** Root app component — handles initialization, theme, and routing. */
export function App() {
  const { t, i18n } = useTranslation();
  // One field at a time: whatever this component subscribes to renders the whole app again.
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const isLoading = useAuthStore((s) => s.isLoading);
  const locked = useAuthStore((s) => s.locked);
  const checkSession = useAuthStore((s) => s.checkSession);
  const loadAppInfo = useAuthStore((s) => s.loadAppInfo);
  const theme = useUiStore((s) => s.theme);
  const loadSettings = useSettingsStore((s) => s.loadSettings);
  const settingsLoaded = useSettingsStore((s) => s.isLoaded);
  const storedLanguage = useSettingsStore((s) => s.settings['language'] || 'en');
  const loadCurrentShift = useShiftStore((s) => s.loadCurrentShift);

  // The first start asks what this device is for
  const [deviceChosen, setDeviceChosen] = useState<boolean | null>(null);

  useEffect(() => {
    if (window.api?.device?.getConfig) {
      window.api.device.getConfig()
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
    loadAppInfo();
  }, [checkSession, loadAppInfo]);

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
      i18n.changeLanguage(storedLanguage);
      document.documentElement.dir = storedLanguage === 'ar' ? 'rtl' : 'ltr';
      document.documentElement.lang = storedLanguage;
      try { localStorage.setItem('pharmasys-lang', storedLanguage); } catch { /* ignore */ }
    }
  }, [settingsLoaded, storedLanguage, i18n]);

  // Notify main process that renderer is ready + listen for startup generation results
  useEffect(() => {
    if (window.api?.notifyReady) {
      window.api.notifyReady();
    }
    if (window.api?.onStartupRecurringGenerated) {
      window.api.onStartupRecurringGenerated(({ count }) => {
        if (count > 0) {
          toast.info(
            i18n.t('Auto-generated {{count}} recurring expense(s) on startup', { count }),
            { duration: 6000 }
          );
        }
      });
    }
  }, [i18n]);

  // Session expiry listener
  useEffect(() => {
    if (!window.api?.auth?.onSessionExpired) return;
    const stop = window.api.auth.onSessionExpired(() => useAuthStore.getState().endSession('expired'));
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
        toastOptions={{ duration: 4000, className: 'text-sm' }}
      />
    </DirectionProvider>
  );
}

/** The dashboard, or the first page of those who may not see it. */
function HomePage() {
  const { t } = useTranslation();
  const firstPage = useFirstPage();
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

        {/* Phase 2 — POS */}
        <Route path="/pos" element={
          <ProtectedRoute permission="pos.sales">
            <POSPage />
          </ProtectedRoute>
        } />

        {/* Phase 3 — Inventory */}
        <Route path="/inventory" element={
          <ProtectedRoute anyPermission={INVENTORY_PAGE}>
            <InventoryPage />
          </ProtectedRoute>
        } />
        <Route path="/inventory/quick-entry" element={
          <ProtectedRoute permission="inventory.products.manage">
            <QuickStockEntryPage />
          </ProtectedRoute>
        } />
        <Route path="/inventory/price-update" element={
          <ProtectedRoute permission="inventory.batches.manage">
            <BulkPriceUpdatePage />
          </ProtectedRoute>
        } />

        {/* Phase 4 — Finance */}
        <Route path="/transactions" element={
          <ProtectedRoute anyPermission={['finance.transactions.view', 'finance.transactions.view_own']}>
            <TransactionsPage />
          </ProtectedRoute>
        } />
        <Route path="/expenses" element={
          <ProtectedRoute permission="finance.expenses.view">
            <ExpensesPage />
          </ProtectedRoute>
        } />
        <Route path="/cash-exchanges" element={
          <ProtectedRoute anyPermission={['finance.cash_exchanges.view', 'finance.cash_exchanges.view_own', 'finance.cash_exchanges.manage']}>
            <CashExchangesPage />
          </ProtectedRoute>
        } />
        <Route path="/shifts" element={
          <ProtectedRoute anyPermission={['finance.shifts.view', 'finance.shifts.view_own']}>
            <ShiftsPage />
          </ProtectedRoute>
        } />
        <Route path="/purchases" element={
          <ProtectedRoute anyPermission={['purchases.view', 'purchases.manage']}>
            <PurchasesPage />
          </ProtectedRoute>
        } />

        {/* Phase 5 — Reports */}
        <Route path="/cash-flow" element={
          <ProtectedRoute permission="reports.cash_flow">
            <Suspense fallback={<LazyFallback />}><CashFlowPage /></Suspense>
          </ProtectedRoute>
        } />
        <Route path="/profit-loss" element={
          <ProtectedRoute permission="reports.profit_loss">
            <Suspense fallback={<LazyFallback />}><ProfitLossPage /></Suspense>
          </ProtectedRoute>
        } />
        <Route path="/stock-ledger" element={
          <ProtectedRoute permission="inventory.stock_ledger">
            <Suspense fallback={<LazyFallback />}><StockLedgerPage /></Suspense>
          </ProtectedRoute>
        } />
        <Route path="/inventory/product/:productId" element={
          <ProtectedRoute permission="inventory.valuation">
            <Suspense fallback={<LazyFallback />}><ProductProfilePage /></Suspense>
          </ProtectedRoute>
        } />
        {/* Phase 5 — Admin */}
        <Route path="/users" element={
          <ProtectedRoute adminOnly>
            <UsersPage />
          </ProtectedRoute>
        } />
        <Route path="/audit" element={
          <ProtectedRoute adminOnly>
            <AuditPage />
          </ProtectedRoute>
        } />
        <Route path="/settings" element={
          <ProtectedRoute adminOnly>
            <SettingsPage />
          </ProtectedRoute>
        } />
        <Route path="/device-setup" element={
          <ProtectedRoute adminOnly>
            <DeviceSetupPage />
          </ProtectedRoute>
        } />

        {/* Catch-all */}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}

import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { usePrompt } from '@/components/ui/prompt-dialog';
import { toast } from 'sonner';
import { useShiftStore } from '@/stores/shift.store';
import { useSettingsStore } from '@/stores/settings.store';
import { useAuthStore } from '@/stores/auth.store';
import { useCartStore, type CartItem } from '@/stores/cart.store';
import { PRODUCTS_CHANGED, STOCK_CHANGED } from '@/stores/products.store';
import { api } from '@/api';
import type { Transaction } from '@/api/types';
import { ProductGrid } from './ProductGrid';
import { CartPanel } from './CartPanel';
import { AddToCartModal } from './AddToCartModal';
import { OpenShiftModal } from './OpenShiftModal';
import { CheckoutModal } from './CheckoutModal';
import { ReceiptModal } from './ReceiptModal';
import { HeldSalesSheet } from './HeldSalesSheet';
import { Button } from '@/components/ui/button';
import { AlertTriangle } from 'lucide-react';

export function POSPage() {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const prompt = usePrompt();
  const currentShift = useShiftStore((s) => s.currentShift);
  const isStaleShift = useShiftStore((s) => s.isStaleShift);
  const shiftsEnabled = useSettingsStore((s) => s.getSetting('shifts_enabled') !== 'false');
  const isAdmin = useAuthStore((s) => s.currentUser?.role === 'admin');

  const [shiftModalOpen, setShiftModalOpen] = useState(false);
  const [selectedProductId, setSelectedProductId] = useState<number | null>(null);
  const [addToCartOpen, setAddToCartOpen] = useState(false);
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [receiptOpen, setReceiptOpen] = useState(false);
  const [heldSalesOpen, setHeldSalesOpen] = useState(false);
  const [lastTransaction, setLastTransaction] = useState<Transaction | null>(null);
  const [productRefreshKey, setProductRefreshKey] = useState(0);

  // Refresh product grid when products or stock change, here or on another computer
  useEffect(() => {
    const handler = () => setProductRefreshKey((k) => k + 1);
    const events = [PRODUCTS_CHANGED, STOCK_CHANGED];
    events.forEach((event) => window.addEventListener(event, handler));
    return () => events.forEach((event) => window.removeEventListener(event, handler));
  }, []);

  const shiftOpen = !shiftsEnabled || currentShift != null || isAdmin;

  // Handlers read the cart imperatively via useCartStore.getState() instead
  // of subscribing to the store, and are stabilised with useCallback so
  // ProductGrid (and its memoised ProductCards) get a stable onProductSelect
  // identity across renders. POSPage renders no cart data itself — CartPanel
  // subscribes to the cart store separately — so subscribing here re-rendered
  // every ProductCard in the catalogue on every +/- click, the worst
  // possible place for a freeze (audit G0).
  const handleProductSelect = useCallback((productId: number) => {
    setSelectedProductId(productId);
    setAddToCartOpen(true);
  }, []);

  const handleCheckout = useCallback(() => {
    if (!shiftOpen) {
      toast.error(t('You must open a shift before making sales.'));
      return;
    }
    if (useCartStore.getState().items.length === 0) return;
    setCheckoutOpen(true);
  }, [shiftOpen, t]);

  const handleCheckoutComplete = useCallback((transaction: Transaction) => {
    setCheckoutOpen(false);
    setLastTransaction(transaction);
    setReceiptOpen(true);
    setProductRefreshKey((k) => k + 1);
  }, []);

  const handleHold = useCallback(async () => {
    if (!shiftOpen) {
      toast.error(t('You must open a shift before holding sales.'));
      return;
    }
    const cart = useCartStore.getState();
    if (cart.items.length === 0) return;
    try {
      // Spread items into plain objects to avoid IPC serialization issues
      // with reactive Zustand state proxies
      const plainItems = cart.items.map(item => ({ ...item }));
      // Non-blocking React dialog — never use window.prompt() (blocking native
      // dialog freezes the Electron window until minimize/restore).
      const promptResult = await prompt({
        title: t('Hold sale'),
        description: t('Customer note (optional)'),
        placeholder: t('Customer note (optional)'),
      });
      if (promptResult === null) return; // user cancelled
      const note = promptResult.trim() || undefined;
      await api.held.save(plainItems, note);
      cart.clear();
      toast.success(t('Sale held successfully'));
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : t('Failed to hold sale'));
    }
  }, [shiftOpen, t, prompt]);

  const handleRetrieveHeld = useCallback(() => {
    setHeldSalesOpen(true);
  }, []);

  const handleRetrieveItems = useCallback(async (items: CartItem[]) => {
    const cart = useCartStore.getState();
    if (cart.items.length > 0) {
      if (!(await confirm({ description: t('Your current cart has items. Retrieving will replace them. Continue?') }))) {
        return;
      }
    }
    cart.clear();
    items.forEach((item) => cart.addItem(item));
    setHeldSalesOpen(false);
  }, [confirm, t]);

  return (
    <div className="flex h-full flex-col">
      {shiftsEnabled && !currentShift && (
        <div className="flex items-center gap-3 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 dark:border-amber-700 dark:bg-amber-950/50">
          <AlertTriangle className="h-5 w-5 shrink-0 text-amber-600 dark:text-amber-400" />
          <p className="flex-1 text-sm font-medium text-amber-800 dark:text-amber-200">
            {t('No shift is currently open. You must open a shift before making sales.')}
          </p>
          <Button
            size="sm"
            variant="warning"
            onClick={() => setShiftModalOpen(true)}
          >
            {t('Open Shift')}
          </Button>
        </div>
      )}

      {shiftsEnabled && currentShift && isStaleShift && (
        <div className="flex items-center gap-3 rounded-lg border border-red-300 bg-red-50 px-4 py-3 dark:border-red-700 dark:bg-red-950/50">
          <AlertTriangle className="h-5 w-5 shrink-0 text-red-600 dark:text-red-400" />
          <p className="flex-1 text-sm font-medium text-red-800 dark:text-red-200">
            {t('Your shift has been open for over 24 hours. Please close it and open a new one to keep cash tracking accurate.')}
          </p>
        </div>
      )}

      <div className="flex min-h-0 flex-1 gap-2 pt-3 xl:gap-3">
        <div data-tour="pos-grid" className="min-h-0 flex-1">
          <ProductGrid onProductSelect={handleProductSelect} refreshKey={productRefreshKey} />
        </div>
        <div data-tour="pos-cart" className="w-cart min-h-0">
          <CartPanel
            onCheckout={handleCheckout}
            onHold={handleHold}
            onRetrieveHeld={handleRetrieveHeld}
            shiftOpen={shiftOpen}
          />
        </div>
      </div>

      <OpenShiftModal open={shiftModalOpen} onOpenChange={setShiftModalOpen} />
      <AddToCartModal
        productId={selectedProductId}
        open={addToCartOpen}
        onOpenChange={setAddToCartOpen}
      />
      <CheckoutModal
        open={checkoutOpen}
        onOpenChange={setCheckoutOpen}
        onComplete={handleCheckoutComplete}
      />
      <ReceiptModal
        open={receiptOpen}
        onOpenChange={setReceiptOpen}
        transaction={lastTransaction}
      />
      <HeldSalesSheet
        open={heldSalesOpen}
        onOpenChange={setHeldSalesOpen}
        onRetrieve={handleRetrieveItems}
      />
    </div>
  );
}

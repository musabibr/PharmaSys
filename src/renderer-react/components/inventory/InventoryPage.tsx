import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation } from 'react-router-dom';
import { hasAnyPermission, resolvePermissions } from '@/lib/permissions';
import { useAuthStore } from '@/stores/auth.store';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { ProductsTab } from './ProductsTab';
import { BatchesTab } from './batches/BatchesTab';
import { BuyTab } from './buy/BuyTab';
import { DeadCapitalTab } from './DeadCapitalTab';
import { SalesHistoryTab } from './SalesHistoryTab';
import { SupplierProductsTab } from './SupplierProductsTab';
import { AdjustmentsTab } from './AdjustmentsTab';
import { StockCountTab } from './stock-count/StockCountTab';
import { placeOf, STOCK_TABS, type StockState, type StockTab } from './places';

export function InventoryPage() {
  const { t } = useTranslation();
  const location = useLocation();
  const user = useAuthStore((s) => s.currentUser);
  const tabs = useMemo(() => {
    const permissions = user ? resolvePermissions(user) : new Set<never>();
    return STOCK_TABS.filter(({ may }) => user && hasAnyPermission(user.role, permissions, may));
  }, [user]);

  const asked = placeOf(location.state as StockState | null);
  const [chosen, setChosen] = useState<StockTab | undefined>(asked?.tab);
  useEffect(() => { if (asked) setChosen(asked.tab); }, [location.key]); // eslint-disable-line react-hooks/exhaustive-deps -- when somebody comes here, not when they choose another tab
  const tab = tabs.find((one) => one.tab === chosen)?.tab ?? tabs[0]?.tab;

  /** A tab that was asked for with something to show begins with it, also when it is open already. */
  const show = (name: StockTab) => (asked?.tab === name && asked.show ? { key: location.key, startWith: asked.show } : { key: name, startWith: undefined });

  return (
    <Tabs value={tab} onValueChange={(next) => setChosen(next as StockTab)} className="flex h-full flex-col">
      <TabsList data-tour="inv-tabs" className="h-11 w-full shrink-0 justify-start gap-0.5 overflow-x-auto">
        {tabs.map((one) => <TabsTrigger key={one.tab} value={one.tab} className="h-9 px-3">{t(one.name)}</TabsTrigger>)}
      </TabsList>

      {tab && (
        <TabsContent value={tab} className="min-h-0 flex-1 overflow-hidden">
          {tab === 'products' && <ProductsTab {...show('products')} />}
          {tab === 'batches' && <BatchesTab {...show('batches')} />}
          {tab === 'buy' && <BuyTab />}
          {tab === 'cycle-counts' && <StockCountTab />}
          {tab === 'adjustments' && <AdjustmentsTab />}
          {tab === 'dead-capital' && <DeadCapitalTab />}
          {tab === 'sales-history' && <SalesHistoryTab />}
          {tab === 'by-supplier' && <SupplierProductsTab />}
        </TabsContent>
      )}
    </Tabs>
  );
}

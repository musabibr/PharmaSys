import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation } from 'react-router-dom';
import {
  Package,
  Layers,
  TrendingUp,
  Skull,
  History,
  Search,
  Scale,
  ClipboardCheck,
} from 'lucide-react';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { ProductsTab } from './ProductsTab';
import { BatchesTab } from './batches/BatchesTab';
import { ReorderTab } from './ReorderTab';
import { DeadCapitalTab } from './DeadCapitalTab';
import { SalesHistoryTab } from './SalesHistoryTab';
import { SupplierProductsTab } from './SupplierProductsTab';
import { AdjustmentsTab } from './AdjustmentsTab';
import { StockCountTab } from './stock-count/StockCountTab';
import { StockCheckTab } from './stock-check/StockCheckTab';
import { useAnyPermission, usePermission } from '@/hooks/usePermission';

// ---------------------------------------------------------------------------
// InventoryPage — tab container for all inventory sub-views
// ---------------------------------------------------------------------------

export function InventoryPage() {
  const { t } = useTranslation();
  const location = useLocation();

  const canViewProducts   = usePermission('inventory.products.view');
  const canViewBatches    = usePermission('inventory.batches.view');
  const canViewExpiry     = useAnyPermission(['inventory.batches.view', 'inventory.expiry_alerts']);
  const canViewReorder    = useAnyPermission(['inventory.reorder', 'inventory.low_stock']);
  const canViewDeadCap      = usePermission('inventory.dead_capital');
  const canViewSalesHistory = usePermission('inventory.batches.view');
  const canViewBySupplier   = usePermission('inventory.products.view');
  const canCheckStock       = usePermission('inventory.stock_ledger');

  // Read initial tab from route state (e.g., navigate('/inventory', { state: { tab: 'reorder' } }))
  const stateTab = (location.state as { tab?: string } | null)?.tab;

  // Determine default tab: route state or first visible tab
  const defaultTab =
    canViewProducts  ? 'products' :
    canViewExpiry    ? 'batches' :
    canViewReorder   ? 'reorder' :
    canViewDeadCap      ? 'dead-capital' :
    canViewSalesHistory ? 'sales-history' :
    canViewBySupplier   ? 'by-supplier' :
    canCheckStock       ? 'stock-check' :
    'products';

  // What has expired is part of the batches tab.
  const tabOf = (name: string) => (name === 'expiry' ? 'batches' : name);
  const [tab, setTab] = useState(tabOf(stateTab || defaultTab));

  // When navigating back with a different state.tab, update the active tab
  useEffect(() => {
    if (stateTab) setTab(tabOf(stateTab));
  }, [stateTab]);

  return (
    <div className="flex h-full flex-col">
      <Tabs value={tab} onValueChange={setTab} className="flex h-full flex-col">
        <TabsList data-tour="inv-tabs" className="w-full justify-start flex-wrap h-auto gap-1 shrink-0">
          {canViewProducts && (
            <TabsTrigger value="products" className="gap-1.5">
              <Package className="h-4 w-4" />
              {t('Products')}
            </TabsTrigger>
          )}
          {canViewExpiry && (
            <TabsTrigger value="batches" className="gap-1.5">
              <Layers className="h-4 w-4" />
              {canViewBatches ? t('Batches & expiry') : t('Expiry')}
            </TabsTrigger>
          )}
          {canViewReorder && (
            <TabsTrigger value="reorder" className="gap-1.5">
              <TrendingUp className="h-4 w-4" />
              {t('Reorder')}
            </TabsTrigger>
          )}
          {canViewDeadCap && (
            <TabsTrigger value="dead-capital" className="gap-1.5">
              <Skull className="h-4 w-4" />
              {t('Dead Capital')}
            </TabsTrigger>
          )}
          {canViewBatches && (
            <TabsTrigger value="adjustments" className="gap-1.5">
              <History className="h-4 w-4" />
              {t('Adjustments')}
            </TabsTrigger>
          )}
          {canViewSalesHistory && (
            <TabsTrigger value="sales-history" className="gap-1.5">
              <History className="h-4 w-4" />
              {t('Sales History')}
            </TabsTrigger>
          )}
          {canViewBatches && (
            <TabsTrigger value="cycle-counts" className="gap-1.5">
              <Scale className="h-4 w-4" />
              {t('Stock Count')}
            </TabsTrigger>
          )}
          {canCheckStock && (
            <TabsTrigger value="stock-check" className="gap-1.5">
              <ClipboardCheck className="h-4 w-4" />
              {t('Is the stock right?')}
            </TabsTrigger>
          )}
          {canViewBySupplier && (
            <TabsTrigger value="by-supplier" className="gap-1.5">
              <Search className="h-4 w-4" />
              {t('Product Sources')}
            </TabsTrigger>
          )}
        </TabsList>

        {canViewProducts && (
          <TabsContent value="products" className="flex-1 overflow-hidden">
            <ProductsTab />
          </TabsContent>
        )}
        {canViewExpiry && (
          <TabsContent value="batches" className="flex-1 min-h-0 overflow-hidden">
            <BatchesTab startWith={stateTab === 'expiry' ? 'expiry' : 'all'} />
          </TabsContent>
        )}
        {canViewReorder && (
          <TabsContent value="reorder" className="flex-1 overflow-hidden">
            <ReorderTab />
          </TabsContent>
        )}
        {canViewDeadCap && (
          <TabsContent value="dead-capital" className="flex-1 overflow-hidden">
            <DeadCapitalTab />
          </TabsContent>
        )}
        {canViewBatches && (
          <TabsContent value="adjustments" className="flex-1 min-h-0 overflow-hidden">
            <AdjustmentsTab />
          </TabsContent>
        )}
        {canViewSalesHistory && (
          <TabsContent value="sales-history" className="flex-1 overflow-hidden">
            <SalesHistoryTab />
          </TabsContent>
        )}
        {canViewBatches && (
          <TabsContent value="cycle-counts" className="flex-1 overflow-hidden">
            <StockCountTab />
          </TabsContent>
        )}
        {canCheckStock && (
          <TabsContent value="stock-check" className="flex-1 min-h-0 overflow-hidden">
            <StockCheckTab />
          </TabsContent>
        )}
        {canViewBySupplier && (
          <TabsContent value="by-supplier" className="flex-1 overflow-hidden">
            <SupplierProductsTab />
          </TabsContent>
        )}
      </Tabs>
    </div>
  );
}

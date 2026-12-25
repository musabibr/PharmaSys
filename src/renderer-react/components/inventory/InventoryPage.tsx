import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation } from 'react-router-dom';
import { Check, ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils';
import { hasAnyPermission, resolvePermissions } from '@/lib/permissions';
import { useAuthStore } from '@/stores/auth.store';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { ProductsTab } from './ProductsTab';
import { BatchesTab } from './batches/BatchesTab';
import { BuyTab } from './buy/BuyTab';
import { DeadCapitalTab } from './DeadCapitalTab';
import { SalesHistoryTab } from './SalesHistoryTab';
import { SupplierProductsTab } from './SupplierProductsTab';
import { AdjustmentsTab } from './AdjustmentsTab';
import { StockCountTab } from './stock-count/StockCountTab';
import { StockCheckTab } from './stock-check/StockCheckTab';
import { placeOf, STOCK_TABS, type StockState, type StockTab } from './places';

/** With more tabs than this, the rare ones go behind "More". */
const IN_ONE_ROW = 5;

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

  const rare = tabs.length > IN_ONE_ROW ? tabs.filter((one) => one.isRare) : [];
  const open = rare.find((one) => one.tab === tab);
  /** A tab that was asked for with something to show begins with it, also when it is open already. */
  const show = (name: StockTab) => (asked?.tab === name && asked.show ? { key: location.key, startWith: asked.show } : { key: name, startWith: undefined });

  return (
    <Tabs value={tab} onValueChange={(next) => setChosen(next as StockTab)} className="flex h-full flex-col">
      <div data-tour="inv-tabs" className="flex h-11 w-full shrink-0 items-center gap-1 rounded-lg bg-muted p-1">
        <TabsList className="h-9 gap-1 bg-transparent p-0">
          {tabs.filter((one) => !rare.includes(one)).map((one) => <TabsTrigger key={one.tab} value={one.tab} className="h-9 px-3.5">{t(one.name)}</TabsTrigger>)}
        </TabsList>
        {rare.length > 0 && (
          <DropdownMenu>
            <DropdownMenuTrigger className={cn('flex h-9 items-center gap-1.5 rounded-md px-3.5 text-sm font-medium text-muted-foreground transition-all hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              open && 'bg-background text-foreground shadow')}>
              {open ? t(open.name) : t('More')}<ChevronDown className="h-4 w-4" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              {rare.map((one) => (
                <DropdownMenuItem key={one.tab} className="min-h-10 gap-2" onSelect={() => setChosen(one.tab)}>
                  <Check className={cn('h-4 w-4', one.tab !== tab && 'invisible')} />{t(one.name)}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>

      {tab && (
        <TabsContent value={tab} className="min-h-0 flex-1 overflow-hidden">
          {tab === 'products' && <ProductsTab {...show('products')} />}
          {tab === 'batches' && <BatchesTab {...show('batches')} />}
          {tab === 'buy' && <BuyTab />}
          {tab === 'cycle-counts' && <StockCountTab />}
          {tab === 'stock-check' && <StockCheckTab />}
          {tab === 'adjustments' && <AdjustmentsTab />}
          {tab === 'dead-capital' && <DeadCapitalTab />}
          {tab === 'sales-history' && <SalesHistoryTab />}
          {tab === 'by-supplier' && <SupplierProductsTab />}
        </TabsContent>
      )}
    </Tabs>
  );
}

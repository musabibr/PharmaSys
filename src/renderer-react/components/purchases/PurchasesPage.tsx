import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router-dom';
import { Building2, ClipboardList, FileText, Loader2, PlusCircle } from 'lucide-react';
import type { Purchase } from '@/api/types';
import { useAnyPermission, usePermission } from '@/hooks/usePermission';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { InvoicesTab } from './InvoicesTab';
import { NewInvoiceTab } from './NewInvoiceTab';
import { OrderListTab } from './OrderListTab';
import { ParkedLines } from './ParkedLines';
import { PaySupplierDialog } from './PaySupplierDialog';
import type { ReorderPrefill } from './ProductPurchasesTab';
import { PurchaseDetailDialog } from './PurchaseDetailDialog';
import { SuppliersTab } from './SuppliersTab';
import { begunInvoices } from './fast-invoice';
import { ALL_INVOICES } from './invoice-list';
import { placeOf, type InvoicesView, type InvoiceWay, type PurchasesState, type PurchasesTab } from './places';
import { useSupplierPaid } from './useSupplierPaid';

// Charts make this view heavy; load it only when opened.
const ProductPurchasesTab = lazy(() => import('./ProductPurchasesTab').then(m => ({ default: m.ProductPurchasesTab })));

/** What was begun is shown at once, unless there is a choice. */
function begunWay(): InvoiceWay | null {
  const { typed, file } = begunInvoices();
  return typed === file ? null : typed ? 'typed' : 'file';
}

const prefillOf = (asked: PurchasesState | null): Partial<ReorderPrefill> | null =>
  asked?.initialSupplierId || asked?.initialProductId ? { supplierId: asked.initialSupplierId, productId: asked.initialProductId } : null;

export default function PurchasesPage() {
  const { t } = useTranslation();
  const location = useLocation();
  const navigate = useNavigate();
  const canView = useAnyPermission(['purchases.view', 'purchases.manage']);
  const canManage = usePermission('purchases.manage');
  const canLookUp = usePermission('purchases.view');
  const canPay = usePermission('purchases.pay');

  const asked = location.state as PurchasesState | null;
  const [start] = useState(() => placeOf(asked));
  const [tab, setTab] = useState<PurchasesTab>(start.tab);
  const [filters, setFilters] = useState({ ...ALL_INVOICES, show: start.show ?? ALL_INVOICES.show });
  const [view, setView] = useState<InvoicesView>(start.view ?? 'list');
  const [byPayment, setByPayment] = useState(start.byPayment ?? false);
  const [productId, setProductId] = useState(asked?.productId ?? null);
  const [way, setWay] = useState<InvoiceWay | null>(() => start.way ?? begunWay());
  /** The tab that a new invoice was begun from. */
  const [backTo, setBackTo] = useState<PurchasesTab | null>(null);
  const [prefill, setPrefill] = useState(() => prefillOf(asked));
  // Remounts the typed invoice when something new is to be ordered.
  const [prefillKey, setPrefillKey] = useState(0);
  /** What the order list says when it opens, such as an invoice that was just saved. */
  const [news, setNews] = useState<string | null>(null);
  const [invoiceId, setInvoiceId] = useState<number | null>(null);
  /** Null: the invoices that name no supplier. */
  const [supplierId, setSupplierId] = useState<number | null | undefined>();
  const [paying, setPaying] = useState<{ supplierId: number | null; invoiceId?: number } | null>(null);
  const [changes, setChanges] = useState(0);
  const changed = useCallback(() => setChanges((n) => n + 1), []);
  const { say, undo } = useSupplierPaid(changed);
  const payInvoice = canPay ? ({ id, supplier_id }: Purchase) => setPaying({ supplierId: supplier_id, invoiceId: id }) : undefined;

  /** Starts typing an invoice, and goes back to `from` when it isn't wanted after all. */
  function typeInvoice(from: PurchasesTab, what: Partial<ReorderPrefill> | null = null) {
    setPrefill(what);
    if (what) setPrefillKey((key) => key + 1);
    setBackTo(from);
    setWay('typed');
    setTab('new');
  }

  // Another screen asks for something. It is forgotten then, so that the way back doesn't ask for it again.
  const isStart = useRef(true);
  useEffect(() => {
    const isShown = isStart.current;
    isStart.current = false;
    if (!asked) return;
    navigate(location.pathname, { replace: true, state: null });
    setInvoiceId(asked.purchaseId ?? null);
    setPaying(canPay && asked.paySupplierId !== undefined ? { supplierId: asked.paySupplierId } : null);
    setSupplierId(canPay ? undefined : asked.paySupplierId);
    if (isShown) return;
    const place = placeOf(asked);
    if (place.way === 'typed') { typeInvoice('invoices', prefillOf(asked)); return; }
    setTab(place.tab);
    setFilters({ ...ALL_INVOICES, show: place.show ?? ALL_INVOICES.show });
    setView(place.view ?? 'list');
    setByPayment(place.byPayment ?? false);
    setProductId(asked.productId ?? null);
    setWay(place.way ?? begunWay());
  // eslint-disable-next-line react-hooks/exhaustive-deps -- once for every call of the page
  }, [location.key]);

  function changeTab(next: string) {
    setNews(null);
    setPrefill(null);
    setBackTo(null);
    if (next === 'new') setWay(begunWay());
    setTab(next as PurchasesTab);
  }

  function chooseWay(next: InvoiceWay | null) {
    setPrefill(null);
    if (next === null && backTo) setTab(backTo);
    setBackTo(null);
    setWay(next);
  }

  if (!canView) {
    return (
      <div className="flex h-full items-center justify-center text-muted-foreground">
        {t('You do not have permission to view purchases')}
      </div>
    );
  }

  const shownTab = tab === 'new' && !canManage ? 'invoices' : tab;
  const shownView = (view === 'product' && !canLookUp) || (view === 'parked' && !canManage) ? 'list' : view;
  const toList = () => setView('list');

  return (
    <>
      <Tabs value={shownTab} onValueChange={changeTab} className="flex h-full flex-col">
        <TabsList className="mx-4 mt-2 h-11 self-start">
          <TabsTrigger value="invoices" className="h-9 gap-1.5 px-4"><FileText className="h-4 w-4" />{t('Invoices')}</TabsTrigger>
          {canManage && <TabsTrigger value="new" className="h-9 gap-1.5 px-4" data-tour="purchases-add"><PlusCircle className="h-4 w-4" />{t('New invoice')}</TabsTrigger>}
          <TabsTrigger value="orders" className="h-9 gap-1.5 px-4"><ClipboardList className="h-4 w-4" />{t('Order list')}</TabsTrigger>
          <TabsTrigger value="suppliers" className="h-9 gap-1.5 px-4" data-tour="purchases-suppliers"><Building2 className="h-4 w-4" />{t('Suppliers & debts')}</TabsTrigger>
        </TabsList>

        <TabsContent value="invoices" className="mt-0 min-h-0 flex-1 overflow-hidden" data-tour="purchases-list">
          {shownView === 'list' && (
            <InvoicesTab
              filters={filters} onFilters={setFilters} changes={changes} onOpen={({ id }) => setInvoiceId(id)} onPay={payInvoice}
              onNew={canManage ? () => changeTab('new') : undefined}
              onByProduct={canLookUp ? () => { setProductId(null); setView('product'); } : undefined}
              onParked={canManage ? () => setView('parked') : undefined}
            />
          )}
          {shownView === 'product' && (
            <Suspense fallback={<div className="flex h-40 items-center justify-center"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>}>
              <ProductPurchasesTab
                initialProductId={productId} onBack={toList} onOpenInvoice={setInvoiceId}
                onReorder={canManage ? (what) => { setProductId(what.productId); typeInvoice('invoices', what); } : undefined}
              />
            </Suspense>
          )}
          {shownView === 'parked' && <ParkedLines onBack={toList} />}
        </TabsContent>

        {canManage && (
          <TabsContent value="new" className="mt-0 min-h-0 flex-1 overflow-hidden">
            <NewInvoiceTab
              key={prefillKey} way={way} onWay={chooseWay} prefill={prefill}
              onTyped={(text) => { changeTab('orders'); setNews(text); }}
              onRead={() => { changeTab('invoices'); setFilters(ALL_INVOICES); toList(); }}
            />
          </TabsContent>
        )}

        <TabsContent value="orders" className="mt-0 min-h-0 flex-1 overflow-hidden">
          <OrderListTab news={news} onArrived={canManage ? () => typeInvoice('orders') : undefined} onOpenInvoice={setInvoiceId} />
        </TabsContent>

        <TabsContent value="suppliers" className="mt-0 min-h-0 flex-1 overflow-hidden">
          <SuppliersTab
            changes={changes} openId={supplierId} onOpen={setSupplierId} onOpenInvoice={setInvoiceId} byPayment={byPayment} onByPayment={setByPayment}
            onPay={canPay ? (id, invoiceId) => setPaying({ supplierId: id, invoiceId }) : undefined} onUndo={canPay ? undo : undefined}
            onInvoices={(id) => { setSupplierId(undefined); changeTab('invoices'); setFilters({ ...ALL_INVOICES, supplierId: id }); toList(); }}
          />
        </TabsContent>
      </Tabs>

      {invoiceId !== null && <PurchaseDetailDialog id={invoiceId} changes={changes} onClose={() => setInvoiceId(null)} onChanged={changed} onPay={payInvoice} />}
      {paying && <PaySupplierDialog {...paying} onClose={() => setPaying(null)} onPaid={(payment) => { setPaying(null); say(payment); }} />}
    </>
  );
}

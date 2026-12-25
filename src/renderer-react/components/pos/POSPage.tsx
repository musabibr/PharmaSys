import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle } from 'lucide-react';
import { useAuthStore } from '@/stores/auth.store';
import { useSettingsStore } from '@/stores/settings.store';
import { useShiftStore } from '@/stores/shift.store';
import { Button } from '@/components/ui/button';
import { GoodsBackDialog } from '@/components/finance/goods-back/GoodsBackDialog';
import { CartPanel } from './CartPanel';
import { HeldSalesSheet } from './HeldSalesSheet';
import { OpenShiftModal } from './OpenShiftModal';
import type { PayPanelHandle } from './PayPanel';
import { Shelf } from './Shelf';
import { useScanner } from './useScanner';
import { useTill } from './useTill';

/** The till: goods on one side, the customer's cart with the payment on the other. Nothing opens in between. */
export function POSPage() {
  const { t } = useTranslation();
  const currentShift = useShiftStore((s) => s.currentShift);
  const isStaleShift = useShiftStore((s) => s.isStaleShift);
  const shiftsEnabled = useSettingsStore((s) => s.getSetting('shifts_enabled') !== 'false');
  const isAdmin = useAuthStore((s) => s.currentUser?.role === 'admin');
  const [isOpeningShift, setIsOpeningShift] = useState(false);
  const [isShowingHeld, setIsShowingHeld] = useState(false);
  /** The scanned receipt whose goods come back. */
  const [receipt, setReceipt] = useState<string | null>(null);

  const search = useRef<HTMLInputElement>(null);
  const pay = useRef<PayPanelHandle>(null);
  const till = useTill(search);
  useScanner(till.scan, search);

  const toSearch = () => search.current?.focus();
  const openShift = () => setIsOpeningShift(true);

  return (
    <div className="flex h-full flex-col">
      {shiftsEnabled && !currentShift && (
        <div className="flex items-center gap-3 rounded-lg border border-warning/50 bg-warning/10 px-4 py-2.5">
          <AlertTriangle className="h-5 w-5 shrink-0 text-warning" />
          <p className="flex-1 text-sm font-medium">{isAdmin ? t('No shift is open. What you sell now belongs to no drawer.') : t('No shift is currently open. You must open a shift before making sales.')}</p>
          <Button size="sm" variant="warning" onClick={openShift}>{t('Open Shift')}</Button>
        </div>
      )}
      {shiftsEnabled && currentShift && isStaleShift && (
        <div className="flex items-center gap-3 rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-2.5">
          <AlertTriangle className="h-5 w-5 shrink-0 text-destructive" />
          <p className="flex-1 text-sm font-medium">{t('Your shift has been open for over 24 hours. Please close it and open a new one to keep cash tracking accurate.')}</p>
        </div>
      )}

      <div className="flex min-h-0 flex-1 gap-2 pt-3 xl:gap-3">
        <div className="min-h-0 min-w-0 flex-1">
          <Shelf
            query={till.query} onQuery={till.setQuery} search={search}
            onAdd={till.add} onScan={till.scan} onFound={till.sellFound} onPay={() => pay.current?.enter()} onTell={till.setNotice}
          />
        </div>
        <div data-tour="pos-cart" className="w-cart min-h-0 shrink-0">
          <CartPanel till={till} shiftOpen={!shiftsEnabled || currentShift != null || isAdmin} onOpenShift={openShift} onShowHeld={() => setIsShowingHeld(true)} onGoodsBack={(scanned) => { till.setNotice(null); setReceipt(scanned); }} onLeave={toSearch} pay={pay} />
        </div>
      </div>

      {isOpeningShift && <OpenShiftModal open onOpenChange={(open) => { setIsOpeningShift(open); if (!open) setTimeout(toSearch); }} />}
      <HeldSalesSheet open={isShowingHeld} onOpenChange={setIsShowingHeld} onRetrieve={till.takeUp} />
      {receipt && <GoodsBackDialog start={{ scanned: receipt }} onClose={() => { setReceipt(null); setTimeout(toSearch); }} />}
    </div>
  );
}

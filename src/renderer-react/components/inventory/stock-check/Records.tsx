import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Loader2 } from 'lucide-react';
import { api } from '@/api';
import type { StockCheckRow, StockMovementKind, StockRecord } from '@/api/types';
import { usePermission } from '@/hooks/usePermission';
import { dayText, momentText } from '@/lib/when';
import { Button } from '@/components/ui/button';
import { PAGINATION } from '../../../../core/common/constants';
import { shortNumber } from '../../../../core/common/receipt-code';
import { recordText, signed } from './words';

interface RecordsProps {
  product: StockCheckRow;
  kind: StockMovementKind;
  /** Units of these records that stand below as a difference, so the line above is without them. */
  shownBelow?: number;
  onLeave: (path: string, state: object) => void;
}

/** The invoices, sales, reports, … behind one line, the latest first. */
export function Records({ product, kind, shownBelow = 0, onLeave }: RecordsProps) {
  const { t } = useTranslation();
  const canOpenInvoice = usePermission('purchases.view');
  const canOpenSale = usePermission('finance.transactions.view');
  const [records, setRecords] = useState<StockRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async (page: number) => {
    setLoading(true);
    setError('');
    try {
      const { data, total: all } = await api.reports.stockRecords(product.product_id, kind, page);
      setRecords((known) => (page === 1 ? data : [...known, ...data]));
      setTotal(all);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [product.product_id, kind]);
  useEffect(() => { load(1); }, [load]);

  function open(r: StockRecord) {
    if (r.purchase_id && canOpenInvoice) return () => onLeave('/purchases', { purchaseId: r.purchase_id });
    if (r.transaction_id && canOpenSale) return () => onLeave('/transactions', { transactionId: r.transaction_id });
    return undefined;
  }

  return (
    <div className="mb-1.5 ms-6 rounded-md bg-muted/50 px-3 py-1">
      <ul className="divide-y">
        {records.map((r, i) => {
          const go = open(r);
          const number = r.number && <bdi>{r.transaction_id ? t('Receipt {{number}}', { number: shortNumber(r.number) }) : r.number}</bdi>;
          return (
            <li key={i} className="flex min-h-9 items-center gap-3 py-1">
              <bdi className="w-32 shrink-0 tabular-nums text-muted-foreground">{kind === 'bought' ? dayText(r.at) : momentText(r.at)}</bdi>
              <span className="min-w-0 flex-1 break-words">
                {go ? <button type="button" className="min-h-8 rounded text-primary underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={go}>{number}</button> : number}
                {number && recordText(r, t) && ' · '}<bdi>{recordText(r, t)}</bdi>
              </span>
              <bdi className="max-w-32 shrink-0 truncate text-muted-foreground">{r.username}</bdi>
              <span className="w-16 shrink-0 text-end tabular-nums">{signed(r.units)}</span>
            </li>
          );
        })}
      </ul>
      {shownBelow !== 0 && !loading && (
        <p className="flex min-h-9 items-center gap-3 border-t py-1 text-muted-foreground">
          <span className="flex-1">{shownBelow < 0 ? t('Of these, still missing (see below)') : t('Of these, still too many (see below)')}</span>
          <span className="tabular-nums">{signed(shownBelow)}</span>
        </p>
      )}
      {loading && <Loader2 className="my-2 h-4 w-4 animate-spin text-muted-foreground" aria-label={t('Loading...')} />}
      {error && <p className="py-2 text-destructive" role="alert">{error}</p>}
      {!loading && !error && records.length < total && (
        <Button variant="ghost" size="sm" className="w-full" onClick={() => load(records.length / PAGINATION.DEFAULT_LIMIT + 1)}>{t('… and {{n}} more', { n: total - records.length })}</Button>
      )}
    </div>
  );
}

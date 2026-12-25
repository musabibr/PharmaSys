import { useState, useEffect, useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { api } from '@/api';
import { useShiftStore } from '@/stores/shift.store';
import { useAuthStore } from '@/stores/auth.store';
import { Textarea } from '@/components/ui/textarea';
import type { Shift, ShiftExpectedCash, CashExchange } from '@/api/types';
import { cn, formatAmount, formatCurrency } from '@/lib/utils';
import { dayText, momentText, periodText, timeText } from '@/lib/when';
import { Button } from '@/components/ui/button';
import { DateField } from '@/components/ui/date-field';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Separator } from '@/components/ui/separator';
import { Skeleton } from '@/components/ui/skeleton';
import { ScrollArea } from '@/components/ui/scroll-area';
import { DayMessageButton } from '@/components/reports/DayMessage';
import { DataPagination } from '@/components/ui/data-pagination';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Combobox } from '@/components/ui/combobox';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from '@/components/ui/sheet';
import {
  Clock,
  Play,
  Lock,
  Banknote,
  ArrowDownToLine,
  CalendarDays,
  Filter,
  TrendingDown,
  TrendingUp,
  CheckCircle,
  AlertTriangle,
  User,
  Plus,
  Minus,
  Equal,
  Printer,
  Landmark,
  Pencil,
  ArrowLeftRight,
} from 'lucide-react';
import { CloseShiftDialog } from './CloseShiftDialog';
import { CashDropDialog } from './CashDropDialog';
import { drawerResult, shiftAmounts } from './shift-row';
import { allPages, html, printHtml } from '@/lib/print';
import { useAnyPermission, usePermission } from '@/hooks/usePermission';
import { addDaysISO, todayLocalISO } from '../../../core/common/dates';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function calcDuration(openedAt: string, closedAt: string | null, t: (key: string, opts?: Record<string, unknown>) => string): string {
  const start = new Date(openedAt).getTime();
  const end = closedAt ? new Date(closedAt).getTime() : Date.now();
  const diffMs = Math.max(0, end - start);
  const hours = Math.floor(diffMs / (1000 * 60 * 60));
  const minutes = Math.floor((diffMs % (1000 * 60 * 60)) / (1000 * 60));
  if (hours > 0) {
    return t('{{hours}}h {{minutes}}m', { hours, minutes });
  }
  return t('{{minutes}}m', { minutes });
}

function varianceBadge(
  varianceType: string | null,
  variance: number | null,
  t: (key: string) => string
): React.ReactNode {
  if (varianceType === 'shortage') {
    return (
      <span className="flex items-center gap-1 text-destructive">
        <TrendingDown className="h-3.5 w-3.5" />
        {formatCurrency(Math.abs(variance ?? 0))}
      </span>
    );
  }
  if (varianceType === 'overage') {
    return (
      <span className="flex items-center gap-1 text-amber-600 dark:text-amber-400">
        <TrendingUp className="h-3.5 w-3.5" />
        {formatCurrency(variance ?? 0)}
      </span>
    );
  }
  if (varianceType === 'balanced') {
    return (
      <span className="flex items-center gap-1 text-success">
        <CheckCircle className="h-3.5 w-3.5" />
        {t('Balanced')}
      </span>
    );
  }
  return <span className="text-muted-foreground">{'\u2014'}</span>;
}

// ---------------------------------------------------------------------------
// CashDrop type (from api.cashDrops.getByShift — untyped in API)
// ---------------------------------------------------------------------------

interface CashDrop {
  id: number;
  amount: number;
  reason: string;
  created_at: string;
}

// ---------------------------------------------------------------------------
// OpenShiftDialog (inline, simple)
// ---------------------------------------------------------------------------

interface OpenShiftDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

function OpenShiftDialog({ open, onOpenChange }: OpenShiftDialogProps) {
  const { t } = useTranslation();
  const openShift = useShiftStore((s) => s.openShift);

  const [amount, setAmount] = useState('');
  const [lastCash, setLastCash] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [fetchingLast, setFetchingLast] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;

    setError('');
    setLoading(false);
    setFetchingLast(true);

    let cancelled = false;

    (async () => {
      try {
        const cash = await api.shifts.getLastCash();
        if (cancelled) return;
        setLastCash(cash);
        if (cash !== null && cash > 0) {
          setAmount(String(cash));
        } else {
          setAmount('');
        }
      } catch {
        if (!cancelled) {
          setLastCash(null);
          setAmount('');
        }
      } finally {
        if (!cancelled) setFetchingLast(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [open]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();

    const parsed = parseInt(amount, 10);
    if (isNaN(parsed) || parsed < 0) {
      setError(t('Please enter a valid opening amount'));
      return;
    }

    setError('');
    setLoading(true);
    try {
      await openShift(parsed);
      toast.success(t('Shift opened successfully'));
      onOpenChange(false);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : t('Failed to open shift');
      setError(msg);
    } finally {
      setLoading(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Play className="h-5 w-5" />
            {t('Open New Shift')}
          </DialogTitle>
          <DialogDescription>
            {t('Enter the opening cash amount for this shift.')}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="shift-opening-amount">{t('Opening Amount')} (SDG)</Label>
            <Input
              id="shift-opening-amount"
              type="number"
              step="1"
              min="0"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="0"
              disabled={loading || fetchingLast}
              autoFocus
            />
            {lastCash !== null && lastCash > 0 && (
              <p className="text-xs text-muted-foreground">
                {t('Last closing amount')}: {formatCurrency(lastCash)}
              </p>
            )}
          </div>

          {error && (
            <p className="text-sm text-destructive">{error}</p>
          )}

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={loading}
            >
              {t('Cancel')}
            </Button>
            <Button type="submit" disabled={loading || fetchingLast}>
              {loading ? t('Opening...') : t('Open Shift')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// ShiftReportSheet
// ---------------------------------------------------------------------------

interface ShiftReportSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  shift: Shift | null;
}

function ShiftReportSheet({ open, onOpenChange, shift }: ShiftReportSheetProps) {
  const { t } = useTranslation();

  const canViewExchanges = useAnyPermission(['finance.cash_exchanges.view', 'finance.cash_exchanges.view_own']);
  const [expected, setExpected] = useState<ShiftExpectedCash | null>(null);
  const [cashExchanges, setCashExchanges] = useState<CashExchange[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open || !shift) return;

    let cancelled = false;
    setLoading(true);
    setError('');

    (async () => {
      try {
        const [expectedData, exchangesData] = await Promise.all([
          api.shifts.getExpectedCash(shift.id),
          canViewExchanges ? api.cashExchanges.getAll({ shift_id: shift.id }) : { data: [] },
        ]);
        if (!cancelled) {
          setExpected(expectedData);
          setCashExchanges(exchangesData.data);
        }
      } catch (err: unknown) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : t('Failed to load shift report'));
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [open, shift, canViewExchanges, t]);

  if (!shift) return null;

  const duration = calcDuration(shift.opened_at, shift.closed_at, t);

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="flex w-full flex-col sm:max-w-md">
        <SheetHeader>
          <SheetTitle className="flex items-center gap-2">
            <CalendarDays className="h-5 w-5" />
            {t('Shift Report')} #{shift.id}
          </SheetTitle>
          <SheetDescription>
            {t('Detailed breakdown for this shift.')}
          </SheetDescription>
        </SheetHeader>

        <Separator className="my-2" />

        <ScrollArea className="flex-1">
          <div className="space-y-5 px-1 pb-4">
            {/* Shift Info */}
            <div className="space-y-3">
              <h3 className="text-sm font-semibold text-muted-foreground">{t('Shift Info')}</h3>
              <div className="rounded-lg border p-3 space-y-2">
                <div className="flex justify-between text-sm">
                  <span className="text-muted-foreground">{t('Opened By')}</span>
                  <span className="font-medium">{shift.username ?? `User #${shift.user_id}`}</span>
                </div>
                <div className="flex justify-between text-sm">
                  <span className="text-muted-foreground">{t('Opened At')}</span>
                  <span className="tabular-nums">{momentText(shift.opened_at)}</span>
                </div>
                <div className="flex justify-between text-sm">
                  <span className="text-muted-foreground">{t('Closed At')}</span>
                  <span className="tabular-nums">
                    {shift.closed_at ? momentText(shift.closed_at) : t('Still open')}
                  </span>
                </div>
                <div className="flex justify-between text-sm">
                  <span className="text-muted-foreground">{t('Duration')}</span>
                  <span>{duration}</span>
                </div>
                <div className="flex justify-between text-sm">
                  <span className="text-muted-foreground">{t('Status')}</span>
                  <Badge variant={shift.status === 'open' ? 'success' : 'secondary'}>
                    {shift.status === 'open' ? t('Open') : t('Closed')}
                  </Badge>
                </div>
              </div>
            </div>

            {/* Cash Breakdown */}
            {loading && (
              <div className="space-y-3">
                {Array.from({ length: 7 }).map((_, i) => (
                  <div key={i} className="flex justify-between">
                    <Skeleton className="h-4 w-28" />
                    <Skeleton className="h-4 w-20" />
                  </div>
                ))}
              </div>
            )}

            {error && !loading && (
              <div className="rounded-md border border-destructive/50 bg-destructive/5 p-3 text-center">
                <p className="text-sm text-destructive">{error}</p>
              </div>
            )}

            {!loading && expected && (
              <div className="space-y-3">
                <h3 className="text-sm font-semibold text-muted-foreground">
                  {t('Cash Breakdown')}
                </h3>
                <div className="rounded-lg border p-3 space-y-1">
                  <ReportRow label={t('Opening Amount')} amount={expected.opening_amount} />
                  <ReportRow
                    label={t('Cash Sales')}
                    amount={expected.total_cash_sales}
                    sign="+"
                  />
                  <ReportRow
                    label={t('Cash Returns')}
                    amount={expected.total_cash_returns}
                    sign="-"
                  />
                  <ReportRow
                    label={t('Cash Expenses')}
                    amount={expected.total_cash_expenses}
                    sign="-"
                  />
                  <ReportRow
                    label={t('Cash Withdrawals')}
                    amount={expected.total_cash_drops}
                    sign="-"
                  />
                  <ReportRow
                    label={t('Paid to suppliers')}
                    amount={expected.total_supplier_payments}
                    sign="-"
                  />
                  <ReportRow
                    label={t('Cash Exchanges (given to customers)')}
                    amount={expected.total_cash_exchanges}
                    sign="-"
                  />
                  <Separator className="my-1.5" />
                  <ReportRow
                    label={t('Expected Cash')}
                    amount={expected.expected_cash}
                    sign="="
                    bold
                    highlight
                  />
                </div>
              </div>
            )}

            {/* Bank Summary */}
            {!loading && expected && (expected.total_bank_sales > 0 || expected.total_bank_returns > 0) && (
              <div className="space-y-3">
                <h3 className="text-sm font-semibold text-muted-foreground flex items-center gap-1.5">
                  <Landmark className="h-3.5 w-3.5" />
                  {t('Bank Summary')}
                </h3>
                <div className="rounded-lg border p-3 space-y-1">
                  <ReportRow label={t('Bank Sales')} amount={expected.total_bank_sales} sign="+" />
                  <ReportRow label={t('Bank Returns')} amount={expected.total_bank_returns} sign="-" />
                  <Separator className="my-1.5" />
                  <ReportRow
                    label={t('Net Bank')}
                    amount={expected.total_bank_sales - expected.total_bank_returns}
                    sign="="
                    bold
                    highlight
                  />
                </div>
              </div>
            )}

            {/* Cash Exchanges Detail */}
            {!loading && cashExchanges.length > 0 && (
              <div className="space-y-3">
                <h3 className="text-sm font-semibold text-muted-foreground flex items-center gap-1.5">
                  <ArrowLeftRight className="h-3.5 w-3.5" />
                  {t('Cash Exchanges')}
                </h3>
                <div className="rounded-lg border p-3 space-y-2">
                  {cashExchanges.map((exchange) => (
                    <div key={exchange.id} className="border-b border-border pb-2 last:border-0 last:pb-0">
                      <div className="flex justify-between items-start mb-1">
                        <div className="flex-1">
                          <p className="text-sm font-medium">{exchange.bank_name}</p>
                          <p className="text-xs text-muted-foreground">{t('Ref: {{ref}}', { ref: exchange.reference_number })}</p>
                          {exchange.customer_name && (
                            <p className="text-xs text-muted-foreground">{exchange.customer_name}</p>
                          )}
                        </div>
                        <div className="text-right">
                          <p className="text-sm font-semibold tabular-nums">{formatCurrency(exchange.cash_amount)}</p>
                          <p className="text-xs text-muted-foreground">
                            {momentText(exchange.created_at)}
                          </p>
                        </div>
                      </div>
                      {exchange.notes && (
                        <p className="text-xs text-muted-foreground mt-1">{exchange.notes}</p>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Actual / Variance (closed shifts only) */}
            {shift.status === 'closed' && shift.actual_cash !== null && (
              <div className="space-y-3">
                <h3 className="text-sm font-semibold text-muted-foreground">
                  {t('Closing Result')}
                </h3>
                <div className="rounded-lg border p-3 space-y-2">
                  <div className="flex justify-between text-sm">
                    <span className="text-muted-foreground">{t('Actual Cash')}</span>
                    <span className="font-semibold tabular-nums">
                      {formatCurrency(shift.actual_cash)}
                    </span>
                  </div>
                  <div className="flex justify-between text-sm">
                    <span className="text-muted-foreground">{t('Variance')}</span>
                    {varianceBadge(shift.variance_type, shift.variance, t)}
                  </div>
                  {shift.notes && (
                    <div className="pt-1">
                      <p className="text-xs text-muted-foreground">{t('Notes')}:</p>
                      <p className="text-sm">{shift.notes}</p>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </ScrollArea>

        <Separator className="my-2" />
        <div className="flex justify-end px-1 pb-2">
          <Button
            variant="outline"
            size="sm"
            className="gap-1.5"
            onClick={() => {
              const rows = [
                { label: t('Opened By'), value: shift.username ?? `User #${shift.user_id}` },
                { label: t('Opened At'), value: momentText(shift.opened_at) },
                { label: t('Closed At'), value: shift.closed_at ? momentText(shift.closed_at) : t('Still open') },
                { label: t('Duration'), value: duration },
                { label: t('Status'), value: shift.status === 'open' ? t('Open') : t('Closed') },
              ];
              const cashRows = expected ? [
                { label: t('Opening Amount'), value: formatCurrency(expected.opening_amount) },
                { label: `+ ${t('Cash Sales')}`, value: formatCurrency(expected.total_cash_sales) },
                { label: `- ${t('Cash Returns')}`, value: formatCurrency(expected.total_cash_returns) },
                { label: `- ${t('Cash Expenses')}`, value: formatCurrency(expected.total_cash_expenses) },
                { label: `- ${t('Cash Withdrawals')}`, value: formatCurrency(expected.total_cash_drops) },
                { label: `- ${t('Paid to suppliers')}`, value: formatCurrency(expected.total_supplier_payments) },
                { label: `- ${t('Cash Exchanges (given to customers)')}`, value: formatCurrency(expected.total_cash_exchanges) },
                { label: t('Expected Cash'), value: formatCurrency(expected.expected_cash) },
              ] : [];
              const bankRows = expected && (expected.total_bank_sales > 0 || expected.total_bank_returns > 0) ? [
                { label: `+ ${t('Bank Sales')}`, value: formatCurrency(expected.total_bank_sales) },
                { label: `- ${t('Bank Returns')}`, value: formatCurrency(expected.total_bank_returns) },
                { label: t('Net Bank'), value: formatCurrency(expected.total_bank_sales - expected.total_bank_returns) },
              ] : [];
              const exchangeRows = cashExchanges.length > 0 ? cashExchanges.map(e => ({
                label: `${e.bank_name} (${e.reference_number})`,
                value: formatCurrency(e.cash_amount)
              })) : [];
              const closingRows = shift.status === 'closed' && shift.actual_cash !== null ? [
                { label: t('Actual Cash'), value: formatCurrency(shift.actual_cash) },
                { label: t('Variance'), value: shift.variance_type === 'shortage'
                    ? `-${formatCurrency(Math.abs(shift.variance ?? 0))}`
                    : shift.variance_type === 'overage'
                      ? `+${formatCurrency(shift.variance ?? 0)}`
                      : t('Balanced') },
              ] : [];

              const printout = html`
                <div class="header">
                  <h2>${t('Shift Report')} #${shift.id}</h2>
                </div>
                <div class="summary">
                  ${rows.map(r => html`<p><strong>${r.label}:</strong> ${r.value}</p>`)}
                </div>
                ${cashRows.length > 0 ? html`
                  <h3>${t('Cash Breakdown')}</h3>
                  <table>
                    ${cashRows.map(r => html`<tr><td>${r.label}</td><td class="num">${r.value}</td></tr>`)}
                  </table>
                ` : ''}
                ${bankRows.length > 0 ? html`
                  <h3>${t('Bank Summary')}</h3>
                  <table>
                    ${bankRows.map(r => html`<tr><td>${r.label}</td><td class="num">${r.value}</td></tr>`)}
                  </table>
                ` : ''}
                ${exchangeRows.length > 0 ? html`
                  <h3>${t('Cash Exchanges')}</h3>
                  <table>
                    ${exchangeRows.map(r => html`<tr><td>${r.label}</td><td class="num">${r.value}</td></tr>`)}
                  </table>
                ` : ''}
                ${closingRows.length > 0 ? html`
                  <h3>${t('Closing Result')}</h3>
                  <table>
                    ${closingRows.map(r => html`<tr><td>${r.label}</td><td class="num">${r.value}</td></tr>`)}
                  </table>
                ` : ''}
                ${shift.notes ? html`<p><strong>${t('Notes')}:</strong> ${shift.notes}</p>` : ''}
              `;
              printHtml(printout);
            }}
          >
            <Printer className="h-3.5 w-3.5" />
            {t('Print')}
          </Button>
        </div>
      </SheetContent>
    </Sheet>
  );
}

// ---- Inline ReportRow for the Sheet ----
function ReportRow({
  label,
  amount,
  sign,
  bold,
  highlight,
}: {
  label: string;
  amount: number;
  sign?: '+' | '-' | '=';
  bold?: boolean;
  highlight?: boolean;
}) {
  const signIcon =
    sign === '+' ? <Plus className="h-3.5 w-3.5 text-success" /> :
    sign === '-' ? <Minus className="h-3.5 w-3.5 text-destructive" /> :
    sign === '=' ? <Equal className="h-3.5 w-3.5 text-primary" /> :
    null;

  return (
    <div
      className={cn(
        'flex items-center justify-between py-1.5',
        highlight && 'rounded-md bg-muted/50 px-2 -mx-2',
        bold && 'font-semibold'
      )}
    >
      <span className="flex items-center gap-2 text-sm">
        {signIcon}
        {label}
      </span>
      <span className={cn('tabular-nums text-sm', bold && 'font-bold')}>
        {formatCurrency(amount)}
      </span>
    </div>
  );
}

// ---------------------------------------------------------------------------
// CurrentShiftCard
// ---------------------------------------------------------------------------

interface CurrentShiftCardProps {
  onOpenShift: () => void;
  onCloseShift: () => void;
  onCashDrop: () => void;
}

// ---------------------------------------------------------------------------
// EditOpeningAmountDialog — correct the amount a shift was opened with
// ---------------------------------------------------------------------------

function EditOpeningAmountDialog({ shift, onClose, onSaved }: {
  shift: Shift | null;
  onClose: () => void;
  onSaved?: () => void;
}) {
  const { t } = useTranslation();
  const isAdmin = useAuthStore((s) => s.currentUser?.role === 'admin');
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!shift) return;
    setAmount(String(shift.opening_amount));
    setReason('');
  }, [shift?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const parsed = parseInt(amount, 10);
  // The server asks everyone but an administrator for a reason.
  const complete = parsed >= 0 && (isAdmin || reason.trim() !== '');

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!shift || !complete) return;
    setSaving(true);
    try {
      await useShiftStore.getState().updateOpeningAmount(shift.id, parsed, reason.trim() || undefined);
      toast.success(t('Opening amount updated successfully'));
      onClose();
      onSaved?.();
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : t('Failed to update opening amount'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={!!shift} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Pencil className="h-4 w-4" />
            {t('Edit Opening Amount')}
          </DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="edit-opening-amount">{t('New Opening Amount')} (SDG)</Label>
            <Input
              id="edit-opening-amount"
              type="number"
              step="1"
              min="0"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              disabled={saving}
              autoFocus
            />
          </div>
          {!isAdmin && (
            <div className="space-y-2">
              <Label htmlFor="edit-opening-reason">{t('Reason')} *</Label>
              <Textarea
                id="edit-opening-reason"
                rows={2}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                disabled={saving}
                placeholder={t('Why are you changing the opening amount?')}
                required
              />
            </div>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={saving}>
              {t('Cancel')}
            </Button>
            <Button type="submit" disabled={saving || !complete}>
              {saving ? t('Saving...') : t('Save')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function CurrentShiftCard({ onOpenShift, onCloseShift, onCashDrop }: CurrentShiftCardProps) {
  const { t } = useTranslation();
  const currentShift = useShiftStore((s) => s.currentShift);
  const isLoading = useShiftStore((s) => s.isLoading);
  const canOpen = usePermission('finance.shifts.manage');
  const canClose = usePermission('finance.shifts.close');
  const canCashDrop = usePermission('finance.cash_drops.manage');

  const [editOpening, setEditOpening] = useState(false);

  if (isLoading) {
    return (
      <Card>
        <CardContent className="p-6">
          <div className="space-y-3">
            <Skeleton className="h-6 w-40" />
            <Skeleton className="h-4 w-60" />
            <Skeleton className="h-4 w-48" />
          </div>
        </CardContent>
      </Card>
    );
  }

  if (!currentShift) {
    return (
      <Card className="border-dashed">
        <CardContent className="flex flex-col items-center justify-center py-10 text-center">
          <Clock className="mb-3 h-12 w-12 text-muted-foreground/40" />
          <p className="text-lg font-medium text-muted-foreground">
            {t('No shift is currently open')}
          </p>
          <p className="mt-1 text-sm text-muted-foreground/70">
            {t('No active shift. Start a shift to begin tracking sales.')}
          </p>
          {canOpen && (
            <Button onClick={onOpenShift} className="mt-4 gap-2" data-tour="shift-open">
              <Play className="h-4 w-4" />
              {t('Open Shift')}
            </Button>
          )}
        </CardContent>
      </Card>
    );
  }

  const duration = calcDuration(currentShift.opened_at, null, t);

  return (
    <Card className="border-emerald-500/50 bg-emerald-50/30 dark:bg-emerald-950/10">
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between">
          <CardTitle className="flex items-center gap-2 text-lg">
            <Clock className="h-5 w-5 text-success" />
            {t('Current Shift')}
          </CardTitle>
          <Badge variant="success">{t('Open')}</Badge>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {/* Shift details grid */}
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <p className="text-xs text-muted-foreground">{t('Opened By')}</p>
            <p className="mt-0.5 flex items-center gap-1.5 text-sm font-medium">
              <User className="h-3.5 w-3.5" />
              {currentShift.username ?? `User #${currentShift.user_id}`}
            </p>
          </div>
          <div>
            <p className="text-xs text-muted-foreground">{t('Opened At')}</p>
            <p className="mt-0.5 text-sm font-medium tabular-nums">
              {momentText(currentShift.opened_at)}
            </p>
          </div>
          <div>
            <p className="text-xs text-muted-foreground">{t('Opening Amount')}</p>
            <p className="mt-0.5 flex items-center gap-1.5 text-sm font-medium tabular-nums">
              {formatCurrency(currentShift.opening_amount)}
              {canOpen && (
                <button
                  type="button"
                  onClick={() => setEditOpening(true)}
                  className="rounded p-1 text-primary/60 hover:text-primary hover:bg-primary/10"
                  title={t('Edit Opening Amount')}
                >
                  <Pencil className="h-4 w-4" />
                </button>
              )}
            </p>
          </div>
          <div>
            <p className="text-xs text-muted-foreground">{t('Duration')}</p>
            <p className="mt-0.5 text-sm font-medium">{duration}</p>
          </div>
        </div>

        {/* Actions */}
        {(canClose || canCashDrop) && (
          <div className="flex flex-wrap gap-2">
            {canCashDrop && (
              <Button variant="outline" onClick={onCashDrop} className="gap-2">
                <ArrowDownToLine className="h-4 w-4" />
                {t('Cash Withdrawal')}
              </Button>
            )}
            {canClose && (
              <Button variant="default" onClick={onCloseShift} className="gap-2" data-tour="shift-close">
                <Lock className="h-4 w-4" />
                {t('Close Shift')}
              </Button>
            )}
          </div>
        )}
      </CardContent>

      <EditOpeningAmountDialog
        shift={editOpening ? currentShift : null}
        onClose={() => setEditOpening(false)}
      />
    </Card>
  );
}

// ---------------------------------------------------------------------------
// CashDropsCard
// ---------------------------------------------------------------------------

interface CashDropsCardProps {
  refreshKey: number;
}

function CashDropsCard({ refreshKey }: CashDropsCardProps) {
  const { t } = useTranslation();
  const currentShift = useShiftStore((s) => s.currentShift);

  // Without this right the server refuses the list, and an empty one would say that nothing was taken out.
  const maySee = usePermission('finance.cash_drops.view');
  const [drops, setDrops] = useState<CashDrop[]>([]);
  const [loading, setLoading] = useState(false);

  const fetchDrops = useCallback(async () => {
    if (!currentShift || !maySee) return;
    setLoading(true);
    try {
      const data = await api.cashDrops.getByShift(currentShift.id);
      const items = Array.isArray(data) ? (data as CashDrop[]) : [];
      setDrops(items);
    } catch {
      setDrops([]);
    } finally {
      setLoading(false);
    }
  }, [currentShift, maySee]);

  useEffect(() => {
    fetchDrops();
  }, [fetchDrops, refreshKey]);

  if (!currentShift || !maySee) return null;

  const total = drops.reduce((sum, d) => sum + (d.amount || 0), 0);

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex items-center gap-2">
          <Banknote className="h-5 w-5 text-muted-foreground" />
          <CardTitle className="text-base">{t('Cash Withdrawals')}</CardTitle>
          {drops.length > 0 && (
            <Badge variant="secondary" className="ms-auto">
              {drops.length}
            </Badge>
          )}
        </div>
      </CardHeader>
      <CardContent>
        {loading && (
          <div className="space-y-2">
            {[1, 2].map((n) => (
              <Skeleton key={n} className="h-8 w-full" />
            ))}
          </div>
        )}

        {!loading && drops.length === 0 && (
          <div className="py-6 text-center text-sm text-muted-foreground">
            {t('No cash withdrawals recorded for this shift.')}
          </div>
        )}

        {!loading && drops.length > 0 && (
          <>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('Time')}</TableHead>
                  <TableHead>{t('Amount')}</TableHead>
                  <TableHead>{t('Reason')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {drops.map((drop) => (
                  <TableRow key={drop.id}>
                    <TableCell className="tabular-nums text-muted-foreground">
                      {timeText(drop.created_at)}
                    </TableCell>
                    <TableCell className="font-medium tabular-nums">
                      {formatCurrency(drop.amount)}
                    </TableCell>
                    <TableCell className="max-w-[200px] truncate">
                      {drop.reason || '\u2014'}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <Separator className="my-2" />
            <div className="flex justify-between text-sm font-semibold">
              <span>{t('Total Cash Withdrawals')}</span>
              <span className="tabular-nums">{formatCurrency(total)}</span>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// ShiftHistorySection
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// ForceCloseDialog
// ---------------------------------------------------------------------------

interface ForceCloseDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  shift: Shift | null;
  onComplete: () => void;
}

function ForceCloseDialog({ open, onOpenChange, shift, onComplete }: ForceCloseDialogProps) {
  const { t } = useTranslation();
  const [actualCash, setActualCash] = useState('');
  const [notes, setNotes] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [expectedCash, setExpectedCash] = useState<number | null>(null);

  useEffect(() => {
    if (!open || !shift) return;
    setError('');
    setLoading(false);
    setNotes(t('Force-closed by admin'));

    let cancelled = false;
    (async () => {
      try {
        const data = await api.shifts.getExpectedCash(shift.id);
        if (!cancelled) {
          setExpectedCash(data.expected_cash);
          setActualCash(String(data.expected_cash));
        }
      } catch {
        if (!cancelled) {
          setExpectedCash(null);
          setActualCash('0');
        }
      }
    })();
    return () => { cancelled = true; };
  }, [open, shift, t]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!shift) return;

    const parsed = parseInt(actualCash, 10);
    if (isNaN(parsed) || parsed < 0) {
      setError(t('Please enter a valid amount'));
      return;
    }

    setError('');
    setLoading(true);
    try {
      await api.shifts.forceClose(shift.id, parsed, notes || undefined);
      toast.success(t('Shift force-closed successfully'));
      onOpenChange(false);
      onComplete();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : t('Failed to force-close shift'));
    } finally {
      setLoading(false);
    }
  }

  if (!shift) return null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-destructive">
            <AlertTriangle className="h-5 w-5" />
            {t('Force Close Shift')}
          </DialogTitle>
          <DialogDescription>
            {t('Force-close shift #{{id}} opened by {{user}}.', {
              id: shift.id,
              user: shift.username ?? `User #${shift.user_id}`,
            })}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-2">
            <Label>{t('Actual Cash')} (SDG)</Label>
            <Input
              type="number"
              min="0"
              step="1"
              value={actualCash}
              onChange={(e) => setActualCash(e.target.value)}
              disabled={loading}
              autoFocus
            />
            {expectedCash !== null && (
              <p className="text-xs text-muted-foreground">
                {t('Expected cash')}: {formatCurrency(expectedCash)}
              </p>
            )}
          </div>

          <div className="space-y-2">
            <Label>{t('Notes')}</Label>
            <Input
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              disabled={loading}
            />
          </div>

          {error && <p className="text-sm text-destructive">{error}</p>}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={loading}>
              {t('Cancel')}
            </Button>
            <Button type="submit" variant="destructive" disabled={loading}>
              {loading ? t('Closing...') : t('Force Close')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// ShiftHistorySection
// ---------------------------------------------------------------------------

/** Opening + cash - expenses - taken out is what has to be in the drawer. */
const COLUMNS = ['Who', 'When', 'Opening', 'Cash', 'Bank', 'Expenses', 'Taken out', 'Counted', 'Difference'];
const PRINT_COLOR = { open: '#000', right: '#15803d', missing: '#dc2626', extra: '#b45309' };
const RESULT_BADGE = { open: 'secondary', right: 'success', missing: 'destructive', extra: 'warning' } as const;
const orDash = (amount: number) => (amount ? formatAmount(amount) : '–');

function ShiftAmounts({ shift, onEditOpening }: { shift: Shift; onEditOpening?: () => void }) {
  const { t } = useTranslation();
  const { opening, cash, bank, expenses, takenOut, counted } = shiftAmounts(shift);
  const { text, tone } = drawerResult(shift, t);
  return (
    <>
      <TableCell className="text-end tabular-nums">
        {onEditOpening && (
          <button type="button" title={t('Edit Opening Amount')} onClick={(e) => { e.stopPropagation(); onEditOpening(); }}
            className="me-1 rounded p-1 align-middle text-primary hover:bg-primary/10"><Pencil className="h-3.5 w-3.5" /></button>
        )}
        {formatAmount(opening)}
      </TableCell>
      {[cash, bank, expenses, takenOut].map((amount, i) => <TableCell key={i} className="text-end tabular-nums">{orDash(amount)}</TableCell>)}
      <TableCell className="text-end font-medium tabular-nums">{counted === null ? '' : formatAmount(counted)}</TableCell>
      <TableCell className="text-end"><Badge variant={RESULT_BADGE[tone]} className="whitespace-nowrap">{text}</Badge></TableCell>
    </>
  );
}

interface ShiftHistorySectionProps {
  onSelectShift: (shift: Shift) => void;
  refreshKey: number;
}

function ShiftHistorySection({ onSelectShift, refreshKey }: ShiftHistorySectionProps) {
  const { t } = useTranslation();
  const currentUser = useAuthStore((s) => s.currentUser);
  const isAdmin = currentUser?.role === 'admin';

  const [shifts, setShifts] = useState<Shift[]>([]);
  const [loading, setLoading] = useState(true);
  const [forceCloseShift, setForceCloseShift] = useState<Shift | null>(null);

  // Edit opening amount on shifts (admin=any, non-admin=own today)
  const [editShift, setEditShift] = useState<Shift | null>(null);

  const canEditShift = (shift: Shift) => {
    if (isAdmin) return true;
    return shift.user_id === currentUser?.id && shift.opened_at?.startsWith(todayLocalISO());
  };

  // Filter state
  const [startDate, setStartDate] = useState(() => addDaysISO(todayLocalISO(), -30));
  const [endDate, setEndDate] = useState(todayLocalISO);
  const [statusFilter, setStatusFilter] = useState<'all' | 'open' | 'closed'>('all');
  const [userFilter, setUserFilter] = useState('all');
  const [users, setUsers] = useState<Array<{ id: number; username: string }>>([]);

  // Fetch users for filter dropdown
  useEffect(() => {
    if (isAdmin) api.users.getAll().then(setUsers).catch(() => {});
  }, [isAdmin]);

  // Pagination
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);
  const PAGE_SIZE = 10;

  const filters = useMemo(() => ({
    ...(startDate && { start_date: startDate }),
    ...(endDate && { end_date: endDate }),
    ...(statusFilter !== 'all' && { status: statusFilter }),
    ...(userFilter !== 'all' && { user_id: Number(userFilter) }),
  }), [startDate, endDate, statusFilter, userFilter]);

  const fetchShifts = useCallback(async () => {
    setLoading(true);
    try {
      const result = await api.shifts.getAll({ ...filters, page, limit: PAGE_SIZE });
      setShifts(Array.isArray(result.data) ? result.data : []);
      setTotalPages(result.totalPages || 1);
      setTotal(result.total ?? 0);
    } catch {
      toast.error(t('Failed to load shift history'));
      setShifts([]);
    } finally {
      setLoading(false);
    }
  }, [filters, page, t]);

  useEffect(() => {
    fetchShifts();
  }, [fetchShifts, refreshKey]);

  function handleApply() {
    setPage(1);
    fetchShifts();
  }

  async function handlePrint() {
    if (shifts.length === 0) return;

    let all: Shift[];
    try {
      all = await allPages((p) => api.shifts.getAll({ ...filters, ...p }));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('Failed to load shift history'));
      return;
    }

    const rows = all.map((s) => {
      const { opening, cash, bank, expenses, takenOut, counted } = shiftAmounts(s);
      const { text, tone } = drawerResult(s, t);
      return html`<tr>
        <td class="num">${s.id}</td>
        <td>${s.username ?? `#${s.user_id}`}</td>
        <td>${periodText(s.opened_at, s.closed_at)}</td>
        ${[formatAmount(opening), orDash(cash), orDash(bank), orDash(expenses), orDash(takenOut), counted === null ? '' : formatAmount(counted)].map((amount) => html`<td class="num">${amount}</td>`)}
        <td class="num" style="color:${PRINT_COLOR[tone]}">${text}</td>
      </tr>`;
    });

    const filterInfo = `${dayText(startDate)} – ${dayText(endDate)}, ${t('all amounts in SDG')}`;

    const printout = html`
      <div class="header">
        <h2>${t('Shift History')}</h2>
        <span>${filterInfo}</span>
      </div>
      <table>
        <thead>
          <tr>
            <th>#</th>
            ${COLUMNS.map((name) => html`<th>${t(name)}</th>`)}
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    `;
    printHtml(printout);
  }

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex items-center gap-2">
          <CalendarDays className="h-5 w-5 text-muted-foreground" />
          <CardTitle className="text-base">{t('Shift History')}</CardTitle>
          <span className="text-sm text-muted-foreground">{t('all amounts in SDG')}</span>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {/* Filter bar */}
        <div className="flex flex-wrap items-end gap-3">
          <div className="space-y-1">
            <Label className="text-xs">{t('From')}</Label>
            <DateField className="w-36" aria-label={t('From')} value={startDate} onChange={setStartDate} />
          </div>
          <div className="space-y-1">
            <Label className="text-xs">{t('To')}</Label>
            <DateField className="w-36" aria-label={t('To')} value={endDate} onChange={setEndDate} />
          </div>
          <div className="space-y-1">
            <Label className="text-xs">{t('Status')}</Label>
            <Select
              value={statusFilter}
              onValueChange={(v) => setStatusFilter(v as 'all' | 'open' | 'closed')}
            >
              <SelectTrigger className="h-9 w-[120px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{t('All')}</SelectItem>
                <SelectItem value="open">{t('Open')}</SelectItem>
                <SelectItem value="closed">{t('Closed')}</SelectItem>
              </SelectContent>
            </Select>
          </div>
          {isAdmin && (
            <div className="space-y-1">
              <Label className="text-xs">{t('User')}</Label>
              <Combobox
                value={userFilter}
                onValueChange={setUserFilter}
                options={users.map((u) => ({ value: String(u.id), label: u.username }))}
                allOption={t('All')}
                allValue="all"
                searchPlaceholder={t('Search users...')}
                emptyText={t('No users found')}
                className="h-9 w-[140px]"
              />
            </div>
          )}
          <Button variant="outline" size="sm" onClick={handleApply} className="h-9 gap-1.5">
            <Filter className="h-3.5 w-3.5" />
            {t('Apply')}
          </Button>
          <Button variant="outline" size="sm" onClick={handlePrint} disabled={shifts.length === 0} className="h-9 gap-1.5">
            <Printer className="h-3.5 w-3.5" />
            {t('Print')}
          </Button>
        </div>

        {/* Loading skeleton */}
        {loading && (
          <div className="space-y-2">
            {Array.from({ length: 5 }).map((_, i) => (
              <Skeleton key={i} className="h-12 w-full" />
            ))}
          </div>
        )}

        {/* Empty state */}
        {!loading && shifts.length === 0 && (
          <div className="flex flex-col items-center justify-center py-10 text-muted-foreground">
            <CalendarDays className="mb-2 h-10 w-10 text-muted-foreground/40" />
            <p className="text-sm font-medium">{t('No shifts found')}</p>
          </div>
        )}

        {/* Table */}
        {!loading && shifts.length > 0 && (
          <div className="rounded-md border">
            <Table className="sticky-col">
              <TableHeader>
                <TableRow>
                  <TableHead className="w-[40px]">#</TableHead>
                  {COLUMNS.map((name, i) => <TableHead key={name} className={cn(i > 1 && 'text-end')}>{t(name)}</TableHead>)}
                  {isAdmin && <TableHead />}
                </TableRow>
              </TableHeader>
              <TableBody>
                {shifts.map((shift) => (
                  <TableRow
                    key={shift.id}
                    className="cursor-pointer hover:bg-muted/50"
                    onClick={() => onSelectShift(shift)}
                  >
                    <TableCell className="tabular-nums text-muted-foreground">{shift.id}</TableCell>
                    <TableCell className="font-medium">{shift.username ?? `#${shift.user_id}`}</TableCell>
                    <TableCell className="whitespace-nowrap tabular-nums">{periodText(shift.opened_at, shift.closed_at)}</TableCell>
                    <ShiftAmounts shift={shift} onEditOpening={canEditShift(shift) ? () => setEditShift(shift) : undefined} />
                    {isAdmin && (
                      <TableCell>
                        {shift.status === 'open' && (
                          <Button
                            variant="destructive"
                            size="sm"
                            onClick={(e) => {
                              e.stopPropagation();
                              setForceCloseShift(shift);
                            }}
                          >
                            {t('Force Close')}
                          </Button>
                        )}
                      </TableCell>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}

        {/* Pagination */}
        <DataPagination
          page={page}
          totalPages={totalPages}
          total={total}
          pageSize={PAGE_SIZE}
          onPageChange={setPage}
          className="mt-2"
        />
      </CardContent>

      {/* Force Close Dialog (admin only) */}
      {isAdmin && (
        <ForceCloseDialog
          open={!!forceCloseShift}
          onOpenChange={(v) => { if (!v) setForceCloseShift(null); }}
          shift={forceCloseShift}
          onComplete={() => {
            setForceCloseShift(null);
            fetchShifts();
          }}
        />
      )}

      <EditOpeningAmountDialog shift={editShift} onClose={() => setEditShift(null)} onSaved={fetchShifts} />
    </Card>
  );
}

// ---------------------------------------------------------------------------
// ShiftsPage — main export
// ---------------------------------------------------------------------------

export function ShiftsPage() {
  const { t } = useTranslation();
  const location = useLocation();
  const navigate = useNavigate();
  const loadCurrentShift = useShiftStore((s) => s.loadCurrentShift);

  // Dialog/Sheet state
  const [openShiftOpen, setOpenShiftOpen] = useState(false);
  const [closeShiftOpen, setCloseShiftOpen] = useState(false);
  const [cashDropOpen, setCashDropOpen] = useState(false);
  const [reportShift, setReportShift] = useState<Shift | null>(null);
  const [reportOpen, setReportOpen] = useState(false);

  // Refresh counter — bump to re-fetch child components
  const [refreshKey, setRefreshKey] = useState(0);

  // Ensure current shift is loaded on mount
  useEffect(() => {
    loadCurrentShift();
  }, [loadCurrentShift]);

  async function handleShiftAction() {
    await loadCurrentShift();
    setRefreshKey((k) => k + 1);
  }

  function handleSelectShift(shift: Shift) {
    setReportShift(shift);
    setReportOpen(true);
  }

  // A shift that another page leads to, once: not again on the way back.
  useEffect(() => {
    const { shiftId, dayMessage } = (location.state ?? {}) as { shiftId?: number; dayMessage?: boolean };
    if (!shiftId && !dayMessage) return;
    navigate(location.pathname, { replace: true, state: null });
    if (!shiftId) return;
    api.shifts.getReport(shiftId).then(({ shift }) => { if (shift) handleSelectShift(shift); }, (err: Error) => { toast.error(err.message); });
  }, [location.state]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{t('Shifts')}</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {t('Manage shift operations, cash withdrawals, and review shift history.')}
          </p>
        </div>
        <DayMessageButton isAsked={!!location.state?.dayMessage} />
      </div>

      {/* Current Shift Card */}
      <div data-tour="shift-status">
        <CurrentShiftCard
          onOpenShift={() => setOpenShiftOpen(true)}
          onCloseShift={() => setCloseShiftOpen(true)}
          onCashDrop={() => setCashDropOpen(true)}
        />
      </div>

      {/* Cash Drops (only if shift is open) */}
      <CashDropsCard refreshKey={refreshKey} />

      {/* Shift History */}
      <ShiftHistorySection
        onSelectShift={handleSelectShift}
        refreshKey={refreshKey}
      />

      {/* ---- Dialogs & Sheets ---- */}
      <OpenShiftDialog
        open={openShiftOpen}
        onOpenChange={(v) => {
          setOpenShiftOpen(v);
          if (!v) handleShiftAction();
        }}
      />

      <CloseShiftDialog
        open={closeShiftOpen}
        onOpenChange={setCloseShiftOpen}
        onComplete={handleShiftAction}
      />

      <CashDropDialog
        open={cashDropOpen}
        onOpenChange={setCashDropOpen}
        onComplete={() => {
          setRefreshKey((k) => k + 1);
        }}
      />

      <ShiftReportSheet
        open={reportOpen}
        onOpenChange={setReportOpen}
        shift={reportShift}
      />
    </div>
  );
}

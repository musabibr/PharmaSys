import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Bookmark, CheckCircle2, Clock, Plus, SplitSquareHorizontal, Trash2 } from 'lucide-react';
import type { ExpensePaymentMethod } from '@/api/types';
import { cn, formatCurrency } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { DateField } from '@/components/ui/date-field';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Textarea } from '@/components/ui/textarea';
import { filledIn, newInstallment, stillOpen, withLastCorrected, type PurchaseDetails } from './purchase-details';
import { SupplierSelect } from './SupplierSelect';

interface FormPart {
  details: PurchaseDetails;
  onChange: (change: Partial<PurchaseDetails>) => void;
}

interface PurchaseDetailsFormProps extends FormPart {
  /** False while the date is typed in a way that can't be read. */
  onDateValidity: (valid: boolean) => void;
  /** Received against this order, whose supplier it is. */
  order?: { po_number: string; supplier_name?: string };
  /** What the lines add up to; null for an invoice without lines. */
  linesTotal: number | null;
  /** The total it is saved with. */
  total: number;
  /** Lines of it that are parked for later. */
  parkedCount: number;
  /** The total is asked for with the items. */
  hideTotal?: boolean;
  /** The items. */
  children: ReactNode;
}

const whole = (typed: string) => Math.round(Number(typed) || 0);

/** Whose invoice it is, what was bought (`children`), its total, and how it is paid. */
export function PurchaseDetailsForm({ details, onChange, onDateValidity, order, linesTotal, total, parkedCount, hideTotal, children }: PurchaseDetailsFormProps) {
  const { t } = useTranslation();
  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle>{t('Purchase Details')}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {order && (
            <div className="rounded-md border border-primary/30 bg-primary/5 px-3 py-2 text-sm">
              {t('Receiving against order {{number}}. Adjust quantities and costs to match the invoice; lines you remove stay open on the order.', { number: order.po_number })}
            </div>
          )}
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label>{t('Purchase Date')}</Label>
              <DateField value={details.purchaseDate} onChange={purchaseDate => onChange({ purchaseDate })} onValidityChange={onDateValidity} aria-label={t('Purchase Date')} />
            </div>
            <div className="space-y-1.5">
              <Label>{t('Invoice Number')}</Label>
              <Input value={details.invoiceRef} onChange={e => onChange({ invoiceRef: e.target.value })} placeholder={t('Invoice #')} />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label>{t('Supplier')}</Label>
            {order
              ? <Input value={order.supplier_name ?? ''} disabled />
              : <SupplierSelect value={details.supplierId} onChange={supplierId => onChange({ supplierId })} />}
          </div>
        </CardContent>
      </Card>

      {children}

      <Card>
        <CardContent className="pt-5 space-y-4">
          <div className="grid grid-cols-2 gap-4">
            {!hideTotal && <TotalField details={details} onChange={onChange} linesTotal={linesTotal} parkedCount={parkedCount} />}
            <div className="space-y-1.5">
              <Label>{t('Alert Days Before Due')}</Label>
              <Input type="number" step="1" min="0" max="90" value={details.alertDays} onChange={e => onChange({ alertDays: whole(e.target.value) })} />
              <p className="text-xs text-muted-foreground">{t('Show alert this many days before each due date')}</p>
            </div>
          </div>
          <div className="space-y-1.5">
            <Label>{t('Notes')}</Label>
            <Textarea value={details.notes} onChange={e => onChange({ notes: e.target.value })} placeholder={t('Optional notes')} rows={2} />
          </div>
        </CardContent>
      </Card>

      <Payment details={details} onChange={onChange} total={total} />
    </>
  );
}

/** The invoice's total. With lines it is theirs, unless another one is typed. */
function TotalField({ details, onChange, linesTotal, parkedCount }: FormPart & { linesTotal: number | null; parkedCount: number }) {
  const { t } = useTranslation();
  const { totalAmount, totalOverride } = details;
  return (
    <div className="space-y-1.5 col-span-2">
      <Label className="flex items-center gap-1.5">
        <span className="text-base font-semibold">{t('Invoice Total')} (SDG)</span>
        <span className="text-destructive font-bold">*</span>
        {parkedCount > 0 && (
          <span className="text-xs font-normal text-amber-600 dark:text-amber-400 flex items-center gap-1 ms-2">
            <Bookmark className="h-3 w-3 fill-current" />
            {t('Includes {{n}} parked item(s)', { n: parkedCount })}
          </span>
        )}
      </Label>
      {linesTotal === null ? (
        <Input
          type="number" step="1" min="1" placeholder="0" className="text-lg font-semibold h-11"
          value={totalAmount || ''} onChange={e => onChange({ totalAmount: whole(e.target.value) })}
        />
      ) : (
        <Input
          type="number" step="1" min="0"
          className={cn('text-lg font-semibold h-11', totalOverride !== null ? 'border-primary ring-1 ring-primary' : 'bg-muted/50')}
          value={(totalOverride ?? linesTotal) || ''}
          onChange={e => { const typed = whole(e.target.value); onChange({ totalOverride: typed === linesTotal ? null : typed }); }}
        />
      )}
      <p className="text-xs text-muted-foreground">{t('Confirm this matches the supplier invoice total before saving.')}</p>
      {linesTotal !== null && totalOverride !== null && totalOverride !== linesTotal && (
        <p className="text-xs text-amber-600 dark:text-amber-400 flex items-center gap-1">
          {t('Computed total is {{total}}', { total: formatCurrency(linesTotal) })}
          <button type="button" className="text-primary underline ms-1" onClick={() => onChange({ totalOverride: null })}>{t('Reset')}</button>
        </p>
      )}
    </div>
  );
}

function MethodSelect({ value, onChange, className }: { value: ExpensePaymentMethod; onChange: (method: ExpensePaymentMethod) => void; className?: string }) {
  const { t } = useTranslation();
  return (
    <Select value={value} onValueChange={v => onChange(v as ExpensePaymentMethod)}>
      <SelectTrigger className={className}><SelectValue /></SelectTrigger>
      <SelectContent>
        <SelectItem value="cash">{t('Cash')}</SelectItem>
        <SelectItem value="bank_transfer">{t('Bank Transfer')}</SelectItem>
      </SelectContent>
    </Select>
  );
}

function Payment({ details, onChange, total }: FormPart & { total: number }) {
  const { t } = useTranslation();
  const { paymentType, paymentMethod, bankReference } = details;
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('Payment')}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex gap-4">
          {([['full', t('Pay in Full')], ['installments', t('Installments')]] as const).map(([type, label]) => (
            <label key={type} className="flex items-center gap-2 cursor-pointer">
              <input type="radio" name="paymentType" checked={paymentType === type} onChange={() => onChange({ paymentType: type })} className="accent-primary" />
              <span className="text-sm font-medium">{label}</span>
            </label>
          ))}
        </div>

        {paymentType === 'full' ? (
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label>{t('Payment Method')}</Label>
              <MethodSelect value={paymentMethod} onChange={method => onChange({ paymentMethod: method, bankReference: method === 'bank_transfer' ? bankReference : '' })} />
            </div>
            {paymentMethod === 'bank_transfer' && (
              <div className="space-y-1.5">
                <Label>{t('Reference Number')}*</Label>
                <Input value={bankReference} onChange={e => onChange({ bankReference: e.target.value })} placeholder={t('Enter reference number')} />
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-4">
            <AlreadyPaid details={details} onChange={onChange} total={total} />
            <Schedule details={details} onChange={onChange} total={total} />
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function AlreadyPaid({ details, onChange, total }: FormPart & { total: number }) {
  const { t } = useTranslation();
  const { initialPayment: paid, initialPayMethod, initialPayRef } = details;
  return (
    <div className="rounded-md border bg-muted/30 p-4 space-y-3">
      <div>
        <div className="flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4 text-primary" />
          <Label className="font-semibold text-sm">{t('Amount Already Paid')}</Label>
        </div>
        <p className="text-xs text-muted-foreground mt-1 ms-6">
          {t('Enter the amount already paid to the supplier before recording this invoice')}
        </p>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1">
          <Label className="text-xs text-muted-foreground">{t('Amount')} (SDG)</Label>
          <Input
            type="number" step="1" min="0" max={total || undefined} placeholder="0" className="h-8"
            value={paid || ''} onChange={e => onChange({ initialPayment: whole(e.target.value) })}
          />
        </div>
        <div className="space-y-1">
          <Label className="text-xs text-muted-foreground">{t('Payment Method')}</Label>
          <MethodSelect className="h-8" value={initialPayMethod} onChange={method => onChange({ initialPayMethod: method, initialPayRef: method === 'bank_transfer' ? initialPayRef : '' })} />
        </div>
      </div>
      {initialPayMethod === 'bank_transfer' && paid > 0 && (
        <Input value={initialPayRef} onChange={e => onChange({ initialPayRef: e.target.value })} placeholder={t('Enter reference number')} className="h-8" />
      )}
      {total > 0 && paid > 0 && (
        <div className="flex items-center gap-3 text-xs pt-1 border-t flex-wrap">
          <span>{t('Total')}: <strong>{formatCurrency(total)}</strong></span>
          <span>{t('Already Paid')}: <strong className="text-emerald-600 dark:text-emerald-400">{formatCurrency(paid)}</strong></span>
          {paid > total ? (
            <span className="text-amber-600 dark:text-amber-400 font-medium">
              {t('Overpaying by {{amount}}', { amount: formatCurrency(paid - total) })}
            </span>
          ) : (
            <span>{t('Remaining for installments')}: <strong>{formatCurrency(total - paid)}</strong></span>
          )}
        </div>
      )}
    </div>
  );
}

/** The instalments still to come, or that they are set later. */
function Schedule({ details, onChange, total }: FormPart & { total: number }) {
  const { t } = useTranslation();
  const { initialPayment: paid, deferInstallments, installments } = details;
  // While somebody types in an amount, the box shows what was typed and not what the app would fill in.
  const [typingIn, setTypingIn] = useState<string | null>(null);
  const amounts = filledIn(details, total);
  const open = stillOpen(details, total);
  const corrected = open !== 0 ? withLastCorrected(details, total) : null;
  const change = (key: string, values: { dueDate?: string; amount?: number }) =>
    onChange({ installments: installments.map(i => (i._key === key ? { ...i, ...values } : i)) });
  return (
    <>
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Clock className="h-4 w-4 text-muted-foreground" />
          <Label className="font-semibold text-sm">{t('Remaining Installments')}</Label>
        </div>
        <label htmlFor="defer-installments" className="flex items-center gap-2 cursor-pointer select-none">
          <input
            id="defer-installments" type="checkbox" className="h-4 w-4 rounded border-input accent-primary"
            checked={deferInstallments} onChange={e => onChange({ deferInstallments: e.target.checked })}
          />
          <span className="text-xs text-muted-foreground">{t('Set installments later')}</span>
        </label>
      </div>

      {deferInstallments ? (
        <div className="rounded-md border bg-muted/30 p-4 text-center text-sm text-muted-foreground">
          {t('Installment schedule will be set after purchase creation')}
        </div>
      ) : (
        <>
          <div className="rounded-md border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-10">#</TableHead>
                  <TableHead>{t('Due Date')}</TableHead>
                  <TableHead>{t('Amount')} (SDG)</TableHead>
                  <TableHead className="w-10"></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {installments.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={4} className="text-center text-sm text-muted-foreground py-4">
                      {paid >= total ? t('Full amount covered by initial payment') : t('Add at least one installment')}
                    </TableCell>
                  </TableRow>
                )}
                {installments.map((inst, i) => (
                  <TableRow key={inst._key}>
                    <TableCell className="text-muted-foreground">{i + 1}</TableCell>
                    <TableCell>
                      <Input type="date" value={inst.dueDate} onChange={e => change(inst._key, { dueDate: e.target.value })} className="h-8" />
                    </TableCell>
                    <TableCell>
                      <Input
                        type="number" step="1" min="0" placeholder={String(amounts[i].amount)} className="h-8"
                        value={(typingIn === inst._key ? inst.amount : amounts[i].amount) || ''}
                        onFocus={() => setTypingIn(inst._key)} onBlur={() => setTypingIn(null)}
                        onChange={e => change(inst._key, { amount: whole(e.target.value) })}
                      />
                    </TableCell>
                    <TableCell>
                      <Button
                        variant="ghost" size="icon" className="h-7 w-7 text-muted-foreground hover:text-destructive"
                        onClick={() => onChange({ installments: installments.filter(other => other._key !== inst._key) })}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>

          {installments.length > 0 && total > paid && (
            <p className="text-xs text-muted-foreground">{t('Leave an amount empty and the app fills in what is left.')}</p>
          )}

          <div className="flex items-start justify-between gap-4">
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" onClick={() => onChange({ installments: [...installments, newInstallment()] })} className="gap-1">
                <Plus className="h-3.5 w-3.5" />
                {t('Add Installment')}
              </Button>
              {installments.length > 1 && (
                <Button variant="outline" size="sm" onClick={() => onChange({ installments: installments.map(i => ({ ...i, amount: 0 })) })} className="gap-1">
                  <SplitSquareHorizontal className="h-3.5 w-3.5" />
                  {t('Split Evenly')}
                </Button>
              )}
            </div>
            <div className="text-sm text-end space-y-0.5">
              {paid > 0 && (
                <div>
                  <span className="text-muted-foreground">{t('Already Paid')}: </span>
                  <span className="font-medium text-emerald-600 dark:text-emerald-400">{formatCurrency(paid)}</span>
                </div>
              )}
              <div>
                <span className="text-muted-foreground">{t('Installments')}: </span>
                <span className="font-medium">{formatCurrency(total - paid - open)}</span>
              </div>
              {total > 0 && open !== 0 && (
                <div className={cn('font-medium', open < 0 ? 'text-amber-600 dark:text-amber-400' : 'text-destructive')}>
                  {open < 0 ? t('Overpaying by {{amount}}', { amount: formatCurrency(-open) }) : t('{{amount}} remaining to allocate', { amount: formatCurrency(open) })}
                </div>
              )}
              {corrected && (
                <Button size="sm" className="mt-1" onClick={() => onChange({ installments: corrected })}>
                  {open > 0
                    ? t('Add {{amount}} to the last installment', { amount: formatCurrency(open) })
                    : t('Take {{amount}} off the last installment', { amount: formatCurrency(-open) })}
                </Button>
              )}
            </div>
          </div>
        </>
      )}
    </>
  );
}

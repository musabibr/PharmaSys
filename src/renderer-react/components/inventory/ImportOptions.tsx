import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { PlusCircle } from 'lucide-react';
import { api } from '@/api';
import type { Purchase, Supplier } from '@/api/types';
import { cn } from '@/lib/utils';
import { Combobox } from '@/components/ui/combobox';
import { DateField } from '@/components/ui/date-field';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import type { ImportAction } from './import-rows';

export const ACTION_LABELS: Record<ImportAction, string> = { both: 'Update and add stock', stock: 'Only add stock', update: 'Only update' };

const ACTION_HINTS: Record<ImportAction, string> = {
  both: 'The details and price in the file replace theirs.',
  stock: 'Their details and the price of their other stock stay as they are.',
  update: 'For a file that was exported here and edited: its quantities are not added again.',
};

export interface ImportOptions {
  /** What to do with products that exist already. */
  action: ImportAction;
  /** The invoice the stock came with: 'none', 'new', or the id of one. */
  invoice: string;
  supplierId: string;
  reference: string;
  date: string;
  /** Whether the date typed is one. */
  dateValid: boolean;
}

interface ImportOptionsFormProps {
  options: ImportOptions;
  onChange: (change: Partial<ImportOptions>) => void;
  canUpdate: boolean;
  canInvoice: boolean;
}

/** What to do with products that exist already, and which invoice the stock belongs to. */
export function ImportOptionsForm({ options, onChange, canUpdate, canInvoice }: ImportOptionsFormProps) {
  const { t } = useTranslation();
  const [purchases, setPurchases] = useState<Purchase[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);

  useEffect(() => {
    if (!canInvoice) return;
    api.purchases.getAll({ limit: 100, payment_status_exclude: 'paid' }).then(page => setPurchases(page.data)).catch(() => {});
    api.suppliers.getAll().then(setSuppliers).catch(() => {});
  }, [canInvoice]);

  const newInvoice = options.invoice === 'new' && (
    <span className="flex items-center gap-1.5 font-medium text-primary">
      <PlusCircle className="h-3.5 w-3.5" />
      {t('Create New Invoice from Import')}
    </span>
  );

  return (
    <div className="space-y-4 rounded-lg border p-4">
      {canUpdate && (
        <fieldset>
          <legend className="mb-2 text-sm font-medium">{t('Products that already exist')}</legend>
          <div className="grid gap-3 sm:grid-cols-3">
            {(Object.keys(ACTION_LABELS) as ImportAction[]).map(action => (
              <label
                key={action}
                className={cn(
                  'flex cursor-pointer items-start gap-3 rounded-md border p-3 transition-colors',
                  options.action === action ? 'border-primary bg-primary/5' : 'border-muted hover:border-muted-foreground/40',
                )}
              >
                <input type="radio" name="existing-products" checked={options.action === action} onChange={() => onChange({ action })} className="mt-0.5 accent-primary" />
                <span>
                  <span className="text-sm font-medium">{t(ACTION_LABELS[action])}</span>
                  <span className="mt-0.5 block text-xs text-muted-foreground">{t(ACTION_HINTS[action])}</span>
                </span>
              </label>
            ))}
          </div>
          <p className="mt-2 text-xs text-muted-foreground">{t('Found by barcode, then by name. You can still change it for each row.')}</p>
        </fieldset>
      )}

      {canInvoice && (
        <div className="space-y-2">
          <Label className="text-sm">{t('Invoice / Purchase (optional)')}</Label>
          <Combobox
            value={options.invoice}
            onValueChange={invoice => onChange({ invoice })}
            placeholder={t('Select...')}
            searchPlaceholder={t('Search by invoice number, supplier or reference...')}
            emptyText={t('No matching invoices')}
            options={[
              { value: 'none', label: t('None — do not link to an invoice') },
              { value: 'new', label: t('Create New Invoice from Import'), node: newInvoice || undefined },
              ...purchases.map(p => ({
                value: String(p.id),
                label: [p.purchase_number, p.supplier_name && `— ${p.supplier_name}`, p.invoice_reference && `(${p.invoice_reference})`].filter(Boolean).join(' '),
                keywords: `${p.supplier_name ?? ''} ${p.invoice_reference ?? ''}`,
              })),
            ]}
          />
          <p className="text-xs text-muted-foreground">
            {options.invoice === 'new' ? t('A new invoice is created with all rows that have a quantity, and recorded as paid in full.')
              : options.invoice === 'none' ? t('Stock is added without a purchase record.')
                : t('Rows that have a quantity are added to the selected invoice.')}
          </p>

          {options.invoice === 'new' && (
            <div className="grid grid-cols-2 gap-3 rounded-md border bg-muted/30 p-3">
              <div className="col-span-2 space-y-1.5">
                <Label className="text-xs">{t('Supplier')}</Label>
                <Combobox
                  value={options.supplierId}
                  onValueChange={supplierId => onChange({ supplierId })}
                  options={suppliers.map(s => ({ value: String(s.id), label: s.name }))}
                  allOption={t('No Supplier')}
                  allValue="none"
                  placeholder={t('Select supplier...')}
                  searchPlaceholder={t('Search suppliers...')}
                  emptyText={t('No suppliers found')}
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs" htmlFor="import-reference">{t('Invoice Reference')}</Label>
                <Input id="import-reference" value={options.reference} onChange={e => onChange({ reference: e.target.value })} placeholder={t('e.g. INV-2024-001')} />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs" htmlFor="import-date">{t('Purchase Date')}</Label>
                <DateField id="import-date" value={options.date} onChange={date => onChange({ date })} onValidityChange={dateValid => onChange({ dateValid })} />
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

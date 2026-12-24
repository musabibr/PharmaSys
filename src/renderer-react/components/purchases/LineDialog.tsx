import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Loader2, X } from 'lucide-react';
import { api } from '@/api';
import { useApiCall } from '@/api/hooks';
import { useNumberSetting } from '@/stores/settings.store';
import { formatCurrency, parseCost, unitLabel } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Combobox, type ComboboxOption } from '@/components/ui/combobox';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { UnitInput } from '@/components/ui/unit-input';
import { Label } from '@/components/ui/label';
import { QtyInput } from '@/components/ui/qty-input';
import { Separator } from '@/components/ui/separator';
import { Textarea } from '@/components/ui/textarea';
import { lineTotal } from '../../../core/common/purchase-lines';
import type { Finder } from '../inventory/look-alikes';
import { SameProductQuestion, useSameProduct } from '../inventory/SameProductQuestion';
import {
  applyMarkup, categoryOptions, changeWithMarkup, productDetails, suggestedPrices, withMarkup, type ImportItem, type ParkedLine,
} from './lines';

interface LineDialogProps<T extends ImportItem> {
  /** The line to edit; without one the dialog is closed. */
  line: T | null;
  title: string;
  /** Categories to choose from; loaded when the screen has none. */
  categories?: ComboboxOption[];
  /** Finds the shop's products, to ask when the name looks like one of them. */
  finder?: Finder;
  onClose: () => void;
  /** The dialog waits for it; closing afterwards is up to the screen. */
  onSave: (line: T) => void | Promise<void>;
}

/** Every detail of one invoice line in a form: imported, typed by hand, or parked. */
export function LineDialog<T extends ImportItem>({ line, ...rest }: LineDialogProps<T>) {
  return line && <LineForm key={line._key} line={line} {...rest} />;
}

function Field({ id, label, required, children }: { id?: string; label: string; required?: boolean; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label} {required && <span className="text-destructive">*</span>}</Label>
      {children}
    </div>
  );
}

const NO_CATEGORY = '__none__';

function LineForm<T extends ImportItem>({ line, title, categories, finder, onClose, onSave }: LineDialogProps<T> & { line: T }) {
  const { t } = useTranslation();
  const defaultMarkup = useNumberSetting('default_markup_percent');
  const { data: loaded } = useApiCall(() => (categories ? Promise.resolve([]) : api.categories.getAll()), []);
  const [state, setState] = useState(() => withMarkup(line, defaultMarkup));
  const [smallPriceSetsPack, setSmallPriceSetsPack] = useState(false);
  const [saving, setSaving] = useState(false);
  const { line: draft, markup } = state;
  const notes = (draft as Partial<ParkedLine>).notes;
  // The very same name or barcode needs no question: the line is that product.
  const same = useSameProduct(finder && !finder.exact(draft) ? finder : null, draft.name, draft.barcode);

  const change = <K extends keyof ImportItem>(field: K, value: ImportItem[K]) =>
    setState(prev => changeWithMarkup(prev, field, value as T[K], smallPriceSetsPack));
  const whole = (text: string) => Math.round(Number(text) || 0);
  const suggested = suggestedPrices(draft, defaultMarkup);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (saving || same.isOpen()) return;
    setSaving(true);
    try {
      await onSave(draft);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
      <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{t('Update the item details below.')}</DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit}>
          <div className="space-y-4 py-2">
            <Field id="line-name" label={t('Name')} required>
              <Input id="line-name" value={draft.name} maxLength={60} autoFocus placeholder={t('Product Name')} onChange={e => change('name', e.target.value)} />
              {same.question && (
                <SameProductQuestion
                  found={same.question} isUrgent={same.isUrgent} onOther={() => same.decline(same.question!.product.id)}
                  onUse={() => setState(prev => withMarkup({ ...prev.line, ...productDetails(same.question!.product) }, defaultMarkup))}
                />
              )}
            </Field>
            <Field id="line-generic" label={t('Generic Name')}>
              <Input id="line-generic" value={draft.genericName} maxLength={60} placeholder={t('Generic')} onChange={e => change('genericName', e.target.value)} />
            </Field>
            <Field id="line-barcode" label={t('Barcode')}>
              {/* A scanner ends with Enter, which would save the form. */}
              <Input id="line-barcode" value={draft.barcode} placeholder={t('e.g. 6001234567890')} onChange={e => change('barcode', e.target.value)} onKeyDown={e => { if (e.key === 'Enter') e.preventDefault(); }} />
            </Field>
            <Field label={t('Category')}>
              <Combobox
                value={draft.categoryName || NO_CATEGORY}
                onValueChange={name => change('categoryName', name === NO_CATEGORY ? '' : name)}
                options={categories ?? categoryOptions(loaded ?? [], [draft])}
                allOption={t('None')}
                allValue={NO_CATEGORY}
                placeholder={t('Select category')}
                searchPlaceholder={t('Search categories...')}
                emptyText={t('No categories found')}
              />
            </Field>
            <Field id="line-usage" label={t('Usage Instructions')}>
              <Textarea id="line-usage" rows={2} value={draft.usageInstructions} placeholder={t('e.g. 3 times daily')} onChange={e => change('usageInstructions', e.target.value)} />
            </Field>
            {notes !== undefined && (
              <Field id="line-notes" label={t('Notes')}>
                <Textarea id="line-notes" rows={2} value={notes} placeholder={t('Optional notes about this item')} onChange={e => setState(prev => ({ ...prev, line: { ...prev.line, notes: e.target.value } }))} />
              </Field>
            )}

            <Separator />

            <div className="grid grid-cols-3 gap-3">
              <Field id="line-parent-unit" label={t('Base Unit')}>
                <UnitInput id="line-parent-unit" value={draft.parentUnit} placeholder={t('Box')} onChange={unit => change('parentUnit', unit)} />
              </Field>
              <Field id="line-child-unit" label={t('Small Unit')}>
                <div className="relative">
                  <UnitInput id="line-child-unit" value={draft.childUnit} placeholder={t('Optional')} className={draft.childUnit ? 'pe-8' : ''} onChange={unit => change('childUnit', unit)} />
                  {draft.childUnit && (
                    <button type="button" title={t('Clear small unit')} onClick={() => change('childUnit', '')} className="absolute end-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground">
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </Field>
              <Field id="line-conv" label={t('Conversion Factor')}>
                <Input id="line-conv" type="number" min={1} step={1} disabled={!draft.childUnit} value={draft.childUnit ? (draft.convFactor || '') : ''} onChange={e => change('convFactor', Math.max(1, whole(e.target.value)))} />
              </Field>
            </div>
            {draft.childUnit && draft.convFactor > 1 && (
              <p className="rounded-md bg-muted px-3 py-2 text-sm text-muted-foreground">
                <bdi>1 {unitLabel(draft.parentUnit, 'Base Unit')} = {draft.convFactor} {unitLabel(draft.childUnit)}</bdi>
              </p>
            )}

            <Separator />

            <div className="grid grid-cols-2 gap-3">
              <Field id="line-batch" label={t('Batch #')}>
                <Input id="line-batch" value={draft.batchNumber} onChange={e => change('batchNumber', e.target.value)} />
              </Field>
              <Field id="line-expiry" label={t('Expiry Date')}>
                <Input id="line-expiry" value={draft.expiryDate} placeholder="YYYY-MM-DD" onChange={e => change('expiryDate', e.target.value)} />
              </Field>
            </div>

            <Separator />

            <div className="grid grid-cols-2 gap-3">
              <Field label={t('Qty')} required>
                <QtyInput
                  cf={draft.convFactor || 1}
                  parentUnit={draft.parentUnit}
                  childUnit={draft.childUnit}
                  valueBase={Math.round((draft.quantity || 0) * (draft.convFactor || 1))}
                  onChangeBase={base => change('quantity', base / (draft.convFactor || 1))}
                />
              </Field>
              <Field id="line-cost" label={t('Cost')} required>
                <Input id="line-cost" type="number" min={0} step={0.001} value={draft.costPerParent || ''} onChange={e => change('costPerParent', parseCost(e.target.value))} />
              </Field>
              <Field id="line-sell" label={t('Sell/Base')}>
                <Input id="line-sell" type="number" min={0} step={1} value={draft.sellPrice || ''} placeholder={suggested.pack ? String(suggested.pack) : ''} onChange={e => change('sellPrice', Math.max(0, whole(e.target.value)))} />
              </Field>
              <Field id="line-sell-child" label={t('Sell/Small')}>
                <Input id="line-sell-child" type="number" min={0} step={1} disabled={!draft.childUnit} value={draft.childUnit ? (draft.sellPriceChild || '') : ''} placeholder={suggested.small ? String(suggested.small) : ''} onChange={e => change('sellPriceChild', Math.max(0, whole(e.target.value)))} />
              </Field>
              {draft.childUnit && (
                <label className="flex items-center gap-2 col-span-2 cursor-pointer select-none">
                  <input type="checkbox" checked={smallPriceSetsPack} onChange={e => setSmallPriceSetsPack(e.target.checked)} className="h-4 w-4 rounded border-input accent-primary" />
                  <span className="text-xs text-muted-foreground">{t('Changing small price updates base price')}</span>
                </label>
              )}
              <Field id="line-markup" label={t('Markup %')}>
                <Input id="line-markup" type="number" step={1} disabled={!draft.costPerParent} value={markup || ''} onChange={e => { const pct = whole(e.target.value); setState(prev => applyMarkup(prev, pct)); }} />
              </Field>
            </div>

            {draft.costPerParent > 0 && draft.quantity > 0 && (
              <p className="rounded-md bg-muted px-3 py-2 text-sm font-medium">
                {t('Total')}: {formatCurrency(lineTotal(draft.quantity, draft.costPerParent))}
              </p>
            )}
          </div>

          <DialogFooter className="pt-2">
            <Button type="button" variant="outline" onClick={onClose} disabled={saving}>{t('Cancel')}</Button>
            <Button type="submit" disabled={saving} className="gap-1.5">
              {saving && <Loader2 className="h-4 w-4 animate-spin" />}
              {t('Save Changes')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

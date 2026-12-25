import { changesOf } from '../../../core/common/edits';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Loader2, Package, X } from 'lucide-react';
import type { Product, Category } from '@/api/types';
import { api } from '@/api';
import { invalidateProducts, loadProducts } from '@/stores/products.store';
import { nextBatchNumber } from '@/lib/batch-number';
import { isolated, unitLabel } from '@/lib/utils';
import { useNumberSetting } from '@/stores/settings.store';
import { Input } from '@/components/ui/input';
import { UnitInput } from '@/components/ui/unit-input';
import { Label } from '@/components/ui/label';
import { Button } from '@/components/ui/button';
import { Separator } from '@/components/ui/separator';
import { Switch } from '@/components/ui/switch';
import { Combobox } from '@/components/ui/combobox';
import { ExpiryInput } from '@/components/ui/expiry-input';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { useApiCall } from '@/api/hooks';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { isExpired } from '../../../core/common/expiry';
import { productFinder } from '../../../core/common/purchase-match';
import { neighbour } from './look-alikes';
import { PriceFields } from './PriceFields';
import { SameProductQuestion, useSameProduct } from './SameProductQuestion';
import { priceInput, workOutPrices, type TypedPrices } from './price-entry';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const NO_CATEGORY = '__none__';

// ---------------------------------------------------------------------------
// Props
// ---------------------------------------------------------------------------

interface ProductFormProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  product?: Product | null; // null = create mode
  onSaved: () => void;
  /** What was typed is an existing product: go on with that one. Without it, the form only closes. */
  onUse?: (product: Product) => void;
}

// ---------------------------------------------------------------------------
// ProductForm — create / edit product dialog
// Product-level fields only. Pricing is managed per-batch in BatchForm.
// ---------------------------------------------------------------------------

export function ProductForm({ open, onOpenChange, product, onSaved, onUse }: ProductFormProps) {
  const { t } = useTranslation();
  const isEdit = product != null;
  const defaultMarkup = useNumberSetting('default_markup_percent');

  // ── Product form state ────────────────────────────────────────────────────
  const confirm = useConfirm();
  const [name, setName] = useState('');
  const [genericName, setGenericName] = useState('');
  const [categoryId, setCategoryId] = useState<string>(NO_CATEGORY);
  const [barcode, setBarcode] = useState('');
  const [usageInstructions, setUsageInstructions] = useState('');
  const [parentUnit, setParentUnit] = useState('Box');
  const [childUnit, setChildUnit] = useState('');
  const [conversionFactor, setConversionFactor] = useState(1);
  const [minStockLevel, setMinStockLevel] = useState(0);
  const [requiresExpiry, setRequiresExpiry] = useState(true);

  // ── Initial stock section state (create mode only) ─────────────────────
  const [addStock, setAddStock] = useState(false);
  const [batchNumber, setBatchNumber] = useState('');
  const [expiryDate, setExpiryDate] = useState('');
  const [stockQty, setStockQty] = useState(1);
  const [typedPrices, setTypedPrices] = useState<TypedPrices>({});

  // ── UI state ─────────────────────────────────────────────────────────────
  const [categories, setCategories] = useState<Category[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // ── Is it one that exists already? (create mode only) ──────────────────
  const { data: known } = useApiCall(() => (isEdit ? Promise.resolve([]) : loadProducts()), []);
  const finder = useMemo(() => (isEdit || !known ? null : productFinder(known)), [isEdit, known]);
  const { question, isUrgent, decline, isOpen: isAsked, declined } = useSameProduct(finder, name, barcode);
  const typedField = useRef<HTMLInputElement>(null);

  const packSize = childUnit.trim() ? Math.max(1, Math.floor(conversionFactor)) : 1;
  const priceRules = { packSize, markup: defaultMarkup };

  // ── Fetch categories when dialog opens ───────────────────────────────────
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    (async () => {
      try {
        const data = await api.categories.getAll();
        if (!cancelled) setCategories(Array.isArray(data) ? data : []);
      } catch { /* non-critical */ }
    })();
    return () => { cancelled = true; };
  }, [open]);

  // ── Populate form AFTER categories are loaded (fixes Radix Select blank) ─
  useEffect(() => {
    if (!open) return;
    if (isEdit && product) {
      setName(product.name);
      setGenericName(product.generic_name || '');
      setCategoryId(product.category_id ? String(product.category_id) : NO_CATEGORY);
      setBarcode(product.barcode || '');
      setUsageInstructions(product.usage_instructions || '');
      setParentUnit(product.parent_unit || 'Box');
      setChildUnit(product.child_unit || '');
      setConversionFactor(product.conversion_factor || 1);
      setMinStockLevel(product.min_stock_level || 0);
      setRequiresExpiry(product.requires_expiry !== 0);
    } else {
      setName('');
      setGenericName('');
      setCategoryId(NO_CATEGORY);
      setBarcode('');
      setUsageInstructions('');
      setParentUnit('Box');
      setChildUnit('');
      setConversionFactor(1);
      setMinStockLevel(0);
      setRequiresExpiry(true);
    }
    // Reset stock section
    setAddStock(false);
    setBatchNumber(nextBatchNumber());
    setExpiryDate('');
    setStockQty(1);
    setTypedPrices({});
    setError(null);
  }, [open, isEdit, product, categories]);

  // ── Validation ────────────────────────────────────────────────────────────
  function validate(): boolean {
    if (!name.trim()) {
      setError(t('Product name is required'));
      return false;
    }
    if (conversionFactor < 1) {
      setError(t('Conversion factor must be at least 1'));
      return false;
    }
    if (addStock && !isEdit) {
      if (requiresExpiry && !expiryDate) {
        toast.warning(t('This product is set to require an expiry date, but none was entered.'));
      }
      if (isExpired(expiryDate)) {
        setError(t('Expiry date is in the past'));
        return false;
      }
      if (stockQty < 1) {
        setError(t('Quantity must be at least 1'));
        return false;
      }
      if (!typedPrices.cost) {
        setError(t('Cost per base unit is required when adding stock'));
        return false;
      }
    }
    return true;
  }

  // ── Submit ────────────────────────────────────────────────────────────────
  function useExisting(existing: Product) {
    toast.info(t('The goods go to {{name}}. No second product is made.', { name: isolated(existing.name) }));
    onOpenChange(false);
    if (onUse) onUse(existing);
    else onSaved();
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (isAsked() || !validate()) return;

    // If units-per-pack changed on a product that already has stock, ask how to
    // treat existing stock. Default (dismiss) keeps the physical unit count — no
    // rescale — which prevents the stock-corruption bug.
    let rescaleStock: 'keep_units' | 'keep_packs' | undefined;
    if (isEdit && product && packSize !== (product.conversion_factor ?? 1) && (product.total_stock_base ?? 0) > 0) {
      const keepPacks = await confirm({
        title: t('Units per pack changed'),
        description: t('This product has stock and you changed its units per pack.\n\nKeep the same physical unit count (recommended), or keep the same pack/box count and recompute the units?'),
        confirmLabel: t('Keep pack count'),
        cancelLabel: t('Keep unit count'),
      });
      rescaleStock = keepPacks ? 'keep_packs' : 'keep_units';
    }

    setSaving(true);
    setError(null);

    const productPayload: Partial<Product> = {
      name: name.trim(),
      generic_name: genericName.trim() || null,
      category_id: categoryId !== NO_CATEGORY ? Number(categoryId) : (null as unknown as number),
      barcode: barcode.trim() || null,
      usage_instructions: usageInstructions.trim() || null,
      parent_unit: parentUnit.trim() || 'Box',
      child_unit: childUnit.trim() || '',
      conversion_factor: packSize,
      min_stock_level: Math.max(0, Math.floor(minStockLevel)),
      requires_expiry: requiresExpiry ? 1 : 0,
    };

    try {
      let savedProduct: Product;

      if (isEdit && product) {
        const changes = changesOf(product, productPayload);
        savedProduct = changes ? await api.products.update(product.id, { ...changes, ...(rescaleStock ? { rescaleStock } : {}) }) : product;
        toast.success(t('Product updated'));
      } else {
        savedProduct = await api.products.create(productPayload);
        toast.success(t('Product created'));
        for (const id of declined()) await api.products.markDifferent(savedProduct.id, id, true).catch(() => { /* it is asked again then */ });
      }

      // Create initial batch (create mode only)
      if (!isEdit && addStock && savedProduct?.id) {
        try {
          await api.batches.create({
            product_id: savedProduct.id,
            batch_number: batchNumber.trim() || undefined,
            expiry_date: expiryDate,
            quantity_base: stockQty * packSize,
            ...priceInput(workOutPrices(typedPrices, priceRules), packSize),
          });
          toast.success(t('Stock batch added'));
        } catch (batchErr: unknown) {
          toast.warning(
            t('Product saved but batch failed: {{msg}}', {
              msg: batchErr instanceof Error ? batchErr.message : t('Unknown error'),
            })
          );
        }
      }

      invalidateProducts();
      onSaved();
      onOpenChange(false);
    } catch (err: unknown) {
      setError(
        err instanceof Error
          ? err.message
          : t(isEdit ? 'Failed to update product' : 'Failed to create product')
      );
    } finally {
      setSaving(false);
    }
  }

  const near = useMemo(() => (isEdit || !known ? null : neighbour(known, name)), [isEdit, known, name]);
  const askWhen = (isHere: boolean) => isHere && question && (
    <SameProductQuestion
      found={question} isUrgent={isUrgent} onUse={() => useExisting(question.product)} onOther={() => decline(question.product.id)}
      onFix={question.reason === 'barcode' ? undefined : () => { typedField.current?.focus(); typedField.current?.select(); }}
    />
  );

  // ── Render ────────────────────────────────────────────────────────────────
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {isEdit ? t('Edit Product') : t('Add New Product')}
          </DialogTitle>
          <DialogDescription>
            {isEdit
              ? t('Update the product details below. Manage pricing in the Batches tab.')
              : t('Fill in the details to create a new product.')}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit}>
          <div className="space-y-4 py-2">

            {/* ── Name (required) ───────────────────────────────────────── */}
            <div className="space-y-1.5">
              <Label htmlFor="pf-name">
                {t('Name')} <span className="text-destructive">*</span>
              </Label>
              <Input
                id="pf-name"
                ref={typedField}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={t('e.g. Amoxicillin 500mg')}
                maxLength={60}
                autoFocus
              />
              {question ? askWhen(question.reason !== 'barcode') : near && (
                <p className="text-xs text-muted-foreground">
                  {t(near.by === 'strength' ? 'New product. {{name}} has another strength.' : near.by === 'form' ? 'New product. {{name}} has another form.' : 'New product. {{name}} is from another company.', { name: isolated(near.product.name) })}
                </p>
              )}
            </div>

            {/* ── Generic Name ─────────────────────────────────────────── */}
            <div className="space-y-1.5">
              <Label htmlFor="pf-generic">{t('Generic Name')}</Label>
              <Input
                id="pf-generic"
                value={genericName}
                onChange={(e) => setGenericName(e.target.value)}
                placeholder={t('e.g. Amoxicillin')}
                maxLength={60}
              />
            </div>

            {/* ── Category ─────────────────────────────────────────────── */}
            <div className="space-y-1.5">
              <Label>{t('Category')}</Label>
              <Combobox
                value={categoryId}
                onValueChange={setCategoryId}
                placeholder={t('Select category')}
                searchPlaceholder={t('Search categories...')}
                options={[
                  { value: NO_CATEGORY, label: t('No Category') },
                  ...categories.map((cat) => ({ value: String(cat.id), label: cat.name })),
                ]}
              />
            </div>

            {/* ── Barcode ───────────────────────────────────────────────── */}
            <div className="space-y-1.5">
              <Label htmlFor="pf-barcode">{t('Barcode')}</Label>
              <Input
                id="pf-barcode"
                value={barcode}
                onChange={(e) => setBarcode(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault(); }}
                placeholder={t('e.g. 6001234567890')}
              />
              {askWhen(question?.reason === 'barcode')}
            </div>

            {/* ── Usage Instructions ────────────────────────────────────── */}
            <div className="space-y-1.5">
              <Label htmlFor="pf-usage">{t('Usage Instructions')}</Label>
              <textarea
                id="pf-usage"
                value={usageInstructions}
                onChange={(e) => setUsageInstructions(e.target.value)}
                placeholder={t('e.g. Take 1 capsule 3 times daily after meals')}
                rows={2}
                className="flex w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
              />
            </div>

            <Separator />

            {/* ── Unit configuration ────────────────────────────────────── */}
            <div className="grid grid-cols-3 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="pf-parent-unit">{t('Base Unit')}</Label>
                <UnitInput id="pf-parent-unit" value={parentUnit} onChange={setParentUnit} placeholder={t('Box')} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="pf-child-unit">{t('Small Unit')}</Label>
                <div className="relative">
                  <UnitInput id="pf-child-unit" value={childUnit} onChange={setChildUnit} placeholder={t('Optional')} className={childUnit ? 'pe-8' : ''} />
                  {childUnit && (
                    <button
                      type="button"
                      onClick={() => { setChildUnit(''); setConversionFactor(1); }}
                      className="absolute end-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                      title={t('Clear small unit')}
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="pf-conv-factor">{t('Conversion Factor')}</Label>
                <Input
                  id="pf-conv-factor"
                  type="number"
                  min={1}
                  step={1}
                  value={childUnit ? conversionFactor : ''}
                  onChange={(e) => setConversionFactor(Math.max(1, Math.round(Number(e.target.value) || 1)))}
                  disabled={!childUnit}
                />
              </div>
            </div>

            {/* ── UOM preview ───────────────────────────────────────────── */}
            {childUnit && conversionFactor > 1 && (
              <p className="rounded-md bg-muted px-3 py-2 text-sm text-muted-foreground">
                1 {unitLabel(parentUnit, 'Base Unit')} = {conversionFactor} {unitLabel(childUnit, 'Small Unit')}
              </p>
            )}

            {/* ── CF cascade notice (edit mode) ─────────────────────────── */}
            {isEdit && product && conversionFactor !== (product.conversion_factor || 1) && conversionFactor > 1 && (
              <p className="rounded-md bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 px-3 py-2 text-xs text-amber-700 dark:text-amber-400">
                {t('Changing conversion factor will recalculate all batch child prices automatically.')}
              </p>
            )}

            {/* ── Min stock level ───────────────────────────────────────── */}
            <div className="space-y-1.5">
              <Label htmlFor="pf-min-stock">{t('Min Stock Level')}</Label>
              <Input
                id="pf-min-stock"
                type="number"
                min={0}
                step={1}
                value={minStockLevel}
                onChange={(e) => setMinStockLevel(Number(e.target.value))}
              />
              <p className="text-xs text-muted-foreground">
                {t('With fewer {{unit}} than this, it is on the list of what to buy.', { unit: isolated(unitLabel(parentUnit, 'Box')) })}
              </p>
            </div>

            {/* ── Requires expiry date ──────────────────────────────────── */}
            <label className="flex items-center gap-2 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={requiresExpiry}
                onChange={(e) => setRequiresExpiry(e.target.checked)}
                className="h-4 w-4 accent-primary"
              />
              <span className="text-sm">{t('This product requires an expiry date')}</span>
            </label>

            <Separator />

            {/* ── Add Initial Stock toggle (create mode only) ────────────── */}
            {!isEdit && (
              <div className="flex items-center justify-between">
                <Label htmlFor="pf-add-stock" className="flex items-center gap-2">
                  <Package className="h-4 w-4 text-muted-foreground" />
                  {t('Add Initial Stock')}
                </Label>
                <Switch id="pf-add-stock" checked={addStock} onCheckedChange={setAddStock} />
              </div>
            )}

            {/* ── Stock fields (create mode only, shown when toggle is ON) */}
            {!isEdit && addStock && (
              <div className="space-y-4 rounded-lg border border-dashed p-4">

                {/* Batch number */}
                <div className="space-y-1.5">
                  <Label htmlFor="pf-batch-no">{t('Batch Number')}</Label>
                  <Input
                    id="pf-batch-no"
                    value={batchNumber}
                    onChange={(e) => setBatchNumber(e.target.value)}
                    placeholder={t('Optional — auto-generated if blank')}
                  />
                </div>

                {/* Expiry date */}
                <div className="space-y-1.5">
                  <Label htmlFor="pf-expiry">
                    {t('Expiry Date')} {requiresExpiry && <span className="text-destructive">*</span>}
                  </Label>
                  <ExpiryInput
                    id="pf-expiry"
                    value={expiryDate}
                    onChange={setExpiryDate}
                  />
                </div>

                {/* Quantity */}
                <div className="space-y-1.5">
                  <Label htmlFor="pf-qty">
                    {t('Quantity')} ({unitLabel(parentUnit, 'Base Unit')}) <span className="text-destructive">*</span>
                  </Label>
                  <Input
                    id="pf-qty"
                    type="number"
                    min={1}
                    step={1}
                    value={stockQty}
                    onChange={(e) => setStockQty(Math.max(1, parseInt(e.target.value, 10) || 1))}
                  />
                </div>

                <Separator />
                <PriceFields
                  typed={typedPrices}
                  onChange={setTypedPrices}
                  rules={priceRules}
                  parentUnit={parentUnit}
                  childUnit={childUnit}
                />
              </div>
            )}

            {/* ── Inline error ──────────────────────────────────────────── */}
            {error && (
              <p className="text-sm text-destructive">{error}</p>
            )}
          </div>

          <DialogFooter className="pt-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {t('Cancel')}
            </Button>
            <Button type="submit" disabled={saving}>
              {saving && <Loader2 className="me-2 h-4 w-4 animate-spin" />}
              {isEdit ? t('Save Changes') : t('Create Product')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { Search, Plus, Trash2, Check, Loader2, PackagePlus, ArrowLeft } from 'lucide-react';
import type { Product } from '@/api/types';
import { api, localMessage } from '@/api';
import { loadProducts } from '@/stores/products.store';
import { formatCurrency, formatQuantity, unitLabel, parseCost } from '@/lib/utils';
import { nextBatchNumber } from '@/lib/batch-number';
import { useNumberSetting } from '@/stores/settings.store';
import { readKept, useKept } from '@/hooks/useKept';
import { Input } from '@/components/ui/input';
import { UnitInput } from '@/components/ui/unit-input';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { ExpiryInput } from '@/components/ui/expiry-input';
import { QtyInput } from '@/components/ui/qty-input';
import { isExpired } from '../../../core/common/expiry';
import { lineTotal } from '../../../core/common/purchase-lines';
import { searchProducts } from '../../../core/common/product-search';
import { productFinder } from '../../../core/common/purchase-match';
import { sameProduct, type SameProduct } from './look-alikes';
import { MarginNote, MarkupInput } from './PriceFields';
import { SameProductQuestion } from './SameProductQuestion';
import { priceInput, typedPricesOf, typePrice, workOutPrices, type PriceField, type TypedPrices } from './price-entry';

interface QuickRow {
  _key: string;
  productId?: number;     // set → existing product (add stock + propagate price)
  productName: string;
  isNew: boolean;
  genericName: string;
  usageInstructions: string;
  category: string;
  barcode: string;
  parentUnit: string;
  childUnit: string;
  cf: number;
  minStock: number;
  currentStockBase: number; // existing products: stock on hand, for context
  qtyBase: number;
  prices: TypedPrices;
  expiry: string;
  batchNumber: string;
  /** New ones: products it looks like, but isn't. */
  others?: number[];
}

/** Rows from last time that are not in the stock yet. */
async function notSavedYet(rows: QuickRow[], products: Product[]): Promise<QuickRow[]> {
  const ids = new Map(products.map((p) => [p.name.trim().toLowerCase(), p.id]));
  const saved = await Promise.all(rows.map(async (r) => {
    if (r.isNew) return ids.has(r.productName.trim().toLowerCase());
    return (await api.batches.getByProduct(r.productId!)).some((b) => b.batch_number === r.batchNumber.trim());
  }));
  return rows.filter((_r, i) => !saved[i]);
}

let _seq = 0;
const newKey = () => `qse-${Date.now()}-${_seq++}`;

export function QuickStockEntryPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const defaultMarkup = useNumberSetting('default_markup_percent');

  const [allProducts, setAllProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [rows, setRows] = useState<QuickRow[]>(() => readKept<QuickRow[]>('quick-entry') ?? []);
  useKept('quick-entry', rows.length ? rows : null);
  const [query, setQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const finder = useMemo(() => productFinder(allProducts), [allProducts]);
  /** What was typed as a new product looks like this one. */
  const [question, setQuestion] = useState<SameProduct | null>(null);
  const [declined, setDeclined] = useState<number[]>([]);
  useEffect(() => { setQuestion(null); setDeclined([]); }, [query]);

  useEffect(() => {
    loadProducts().then(async (products) => {
      setAllProducts(products);
      if (rows.length === 0) return;
      const open = await notSavedYet(rows, products); // the program was closed while saving
      setRows(open);
      if (open.length) toast.info(t('What you typed here last time is still here: {{count}} row(s).', { count: open.length }));
    }).catch(() => setAllProducts([]));
    api.categories.getAll()
      .then((cats) => setCategories(cats.map((c: { name: string }) => c.name).filter(Boolean)))
      .catch(() => setCategories([]));
    setTimeout(() => searchRef.current?.focus(), 50);
  }, []);

  const searchResults = useMemo(() => {
    if (query.trim().length < 2) return [];
    const addedIds = new Set(rows.map((r) => r.productId).filter(Boolean));
    return searchProducts(allProducts, query).products.filter((p) => !addedIds.has(p.id)).slice(0, 8);
  }, [query, allProducts, rows]);

  function addExisting(p: Product) {
    const cf = p.conversion_factor && p.conversion_factor > 0 ? p.conversion_factor : 1;
    setRows((prev) => [...prev, {
      _key: newKey(),
      productId: p.id,
      productName: p.name,
      isNew: false,
      genericName: p.generic_name ?? '',
      usageInstructions: p.usage_instructions ?? '',
      category: p.category_name ?? '',
      barcode: p.barcode ?? '',
      parentUnit: p.parent_unit ?? 'Box',
      childUnit: p.child_unit ?? '',
      cf,
      minStock: p.min_stock_level ?? 0,
      currentStockBase: p.total_stock_base ?? 0,
      qtyBase: 0,
      // Prefill with the product's current effective prices so a plain restock
      // keeps the shelf price unless the user changes it.
      prices: typedPricesOf({
        cost_per_parent: 0, selling_price_parent: p.selling_price, selling_price_child: p.selling_price_child,
      }, cf),
      expiry: '',
      batchNumber: nextBatchNumber(),
    }]);
    setQuery('');
    setSearchOpen(false);
    searchRef.current?.focus();
  }

  /** Add something new, unless it looks like a product the shop has: that is asked first. */
  function addNew(name: string, others: number[] = []) {
    const same = sameProduct(finder, { name }, others);
    setQuestion(same);
    setDeclined(others);
    if (same) {
      setSearchOpen(true);
      return;
    }
    setRows((prev) => [...prev, {
      _key: newKey(),
      productId: undefined,
      productName: name.trim(),
      isNew: true,
      others,
      genericName: '',
      usageInstructions: '',
      category: '',
      barcode: '',
      parentUnit: 'Box',
      childUnit: '',
      cf: 1,
      minStock: 0,
      currentStockBase: 0,
      qtyBase: 0,
      prices: {},
      expiry: '',
      batchNumber: nextBatchNumber(),
    }]);
    setQuery('');
    setSearchOpen(false);
    searchRef.current?.focus();
  }

  function update(key: string, patch: Partial<QuickRow>) {
    setRows((prev) => prev.map((r) => (r._key === key ? { ...r, ...patch } : r)));
  }

  /** What was typed for a row and what the other prices work out to. */
  function pricesOf(r: QuickRow) {
    return workOutPrices(r.prices, { packSize: r.cf, markup: defaultMarkup });
  }

  function removeRow(key: string) {
    setRows((prev) => prev.filter((r) => r._key !== key));
  }

  function rowError(r: QuickRow): string | null {
    if (!r.productName.trim()) return t('Product name is required');
    if (r.isNew && r.cf < 1) return t('Conversion factor must be at least 1');
    if (r.isNew && r.cf > 1 && !r.childUnit.trim()) return t('Small unit is required when conversion factor > 1');
    if (r.qtyBase > 0) {
      if (!r.expiry) return t('Expiry date is required for stock');
      if (isExpired(r.expiry)) return t('Expiry date is in the past');
      if (!r.prices.cost) return t('Cost is required for stock');
    }
    return null;
  }

  const firstError = rows.map(rowError).find(Boolean) ?? null;
  const canSave = rows.length > 0 && !firstError && !saving;
  const grandTotal = rows.reduce((sum, r) => sum + lineTotal(r.qtyBase / r.cf, r.prices.cost ?? 0), 0);

  async function handleSave() {
    if (rows.length === 0) return;
    if (firstError) { toast.error(firstError); return; }

    setSaving(true);
    try {
      const items = rows.map((r) => ({
        product_id: r.productId,
        name: r.productName.trim(),
        generic_name: r.genericName.trim() || undefined,
        usage_instructions: r.usageInstructions.trim() || undefined,
        category_name: r.category.trim() || undefined,
        barcode: r.barcode.trim() || undefined,
        parent_unit: r.parentUnit.trim() || 'Box',
        child_unit: r.childUnit.trim() || undefined,
        conversion_factor: r.cf,
        min_stock_level: r.minStock,
        batch_number: r.batchNumber.trim() || undefined,
        expiry_date: r.expiry,
        quantity_base: r.qtyBase,
        ...priceInput(pricesOf(r), r.cf),
      }));

      const results = await api.products.bulkCreate(items);
      const ok = results.filter((x) => x.success).length;
      const failed = results.length - ok;

      if (ok > 0) {
        toast.success(t('{{count}} product(s) saved', { count: ok }));
      }
      if (failed > 0) {
        const firstFail = results.find((x) => !x.success);
        toast.error(t('{{count}} row(s) failed', { count: failed })
          + (firstFail?.error ? `: ${localMessage(firstFail.error)}` : ''));
      }
      for (const [i, { success, id }] of results.entries()) {
        for (const other of rows[i].others ?? []) if (success && id) await api.products.markDifferent(id, other, true).catch(() => { /* it is asked again then */ });
      }
      if (ok > 0) {
        // Keep only the failed rows so they can be corrected and retried.
        setRows((prev) => prev.filter((_r, i) => !results[i]?.success));
        // Refresh the product cache (new products are now matchable).
        // force: this must observe the products just created, and it
        // refreshes the shared cache for every other component too.
        loadProducts({ force: true }).then(setAllProducts).catch(() => {});
      }
    } catch (err) {
      toast.error((err as Error).message || t('Failed to save'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="ghost" size="icon" onClick={() => navigate('/inventory')} title={t('Back to Inventory')}>
          <ArrowLeft className="h-5 w-5" />
        </Button>
        <div className="flex-1 min-w-48">
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <PackagePlus className="h-6 w-6" />
            {t('Quick Stock Entry')}
          </h1>
          <p className="text-sm text-muted-foreground">
            {t('Search to add existing products, or type a new name to create one. Enter stock in boxes and/or strips.')}
          </p>
        </div>
        <div className="flex items-center gap-3">
          <span className="text-sm text-muted-foreground">
            {t('{{count}} row(s)', { count: rows.length })}
            {grandTotal > 0 && <> · {t('Total')}: <span className="font-medium text-foreground">{formatCurrency(grandTotal)}</span></>}
          </span>
          <Button onClick={handleSave} disabled={!canSave}>
            {saving && <Loader2 className="me-1.5 h-4 w-4 animate-spin" />}
            {t('Save All')}
          </Button>
        </div>
      </div>

      {/* Search / add bar */}
      <div className="relative max-w-2xl">
        <div className="flex items-center gap-2">
          <div className="relative flex-1">
            <Search className="absolute start-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input
              ref={searchRef}
              value={query}
              onChange={(e) => { setQuery(e.target.value); setSearchOpen(true); }}
              onFocus={() => setSearchOpen(true)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  if (question) return;
                  if (searchResults.length > 0) addExisting(searchResults[0]);
                  else if (query.trim()) addNew(query);
                }
              }}
              placeholder={t('Search existing products or type a new name...')}
              className="ps-9"
            />
          </div>
          <Button
            variant="outline" size="sm" className="gap-1 shrink-0"
            disabled={!query.trim()}
            onClick={() => addNew(query)}
          >
            <Plus className="h-3.5 w-3.5" />
            {t('Add New')}
          </Button>
        </div>

        {searchOpen && query.trim().length >= 2 && (
          <div className="absolute z-20 mt-1 w-full rounded-md border bg-popover shadow-md">
            {question ? (
              <SameProductQuestion
                found={question} onUse={() => addExisting(question.product)} onOther={() => addNew(query, [...declined, question.product.id])}
                onFix={() => { setQuestion(null); searchRef.current?.focus(); }}
              />
            ) : searchResults.length > 0 ? (
              <div className="max-h-56 overflow-y-auto p-1">
                {searchResults.map((p) => (
                  <button
                    key={p.id}
                    className="w-full flex items-center justify-between text-start px-3 py-2 text-sm hover:bg-accent rounded-sm"
                    onClick={() => addExisting(p)}
                  >
                    <span className="font-medium">{p.name}
                      {p.generic_name && (
                        <span className="text-xs text-muted-foreground ms-2">({p.generic_name})</span>
                      )}
                    </span>
                    {(p.selling_price ?? 0) > 0 && (
                      <span className="text-xs text-muted-foreground">{formatCurrency(p.selling_price!)}</span>
                    )}
                  </button>
                ))}
              </div>
            ) : (
              <div className="p-3 text-center">
                <Button variant="link" size="sm" className="gap-1"
                  onClick={() => addNew(query)}>
                  <Plus className="h-3 w-3" />
                  {t('Add "{{name}}" as new product', { name: query.trim() })}
                </Button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Rows */}
      <div className="space-y-3">
        {rows.length === 0 ? (
          <Card>
            <CardContent className="flex h-40 items-center justify-center text-sm text-muted-foreground">
              {t('No rows yet — search above to add products.')}
            </CardContent>
          </Card>
        ) : rows.map((r) => {
          const err = rowError(r);
          const hasSmall = r.cf > 1;
          const { cost, price, unitCost, unitPrice } = pricesOf(r);
          const enter = (field: PriceField, amount: number) => update(r._key, { prices: typePrice(r.prices, field, amount, r.cf) });
          const pUnit = unitLabel(r.parentUnit, 'unit');
          const cUnit = unitLabel(r.childUnit, 'unit');
          // Don't repeat the generic name when it's already part of the product name.
          const showGeneric = !!r.genericName
            && !r.productName.toLowerCase().includes(r.genericName.toLowerCase());
          return (
            <Card key={r._key}>
              <CardContent className="p-4 space-y-3">
                {/* Header line */}
                <div className="flex items-center gap-2">
                  {r.isNew ? (
                    <Input
                      value={r.productName}
                      onChange={(e) => update(r._key, { productName: e.target.value })}
                      placeholder={t('Product name')}
                      className="h-8 flex-1 font-medium"
                    />
                  ) : (
                    <span className="flex-1 font-medium">
                      {r.productName}
                      {showGeneric && (
                        <span className="ms-2 text-xs font-normal text-muted-foreground">({r.genericName})</span>
                      )}
                    </span>
                  )}
                  {r.isNew
                    ? <Badge variant="secondary" className="gap-1"><Plus className="h-3 w-3" />{t('New')}</Badge>
                    : <Badge variant="outline" className="gap-1 text-green-600"><Check className="h-3 w-3" />{t('Existing')}</Badge>}
                  <Button variant="ghost" size="icon" className="h-8 w-8 shrink-0"
                    onClick={() => removeRow(r._key)} title={t('Remove')}>
                    <Trash2 className="h-4 w-4 text-destructive" />
                  </Button>
                </div>

                {/* Existing products: context line (category, unit ratio, stock, barcode) */}
                {!r.isNew && (
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                    {r.category && <span>{r.category}</span>}
                    {hasSmall && <span>1 {pUnit} = {r.cf} {cUnit}</span>}
                    <span>
                      {t('In stock')}: {formatQuantity(r.currentStockBase, pUnit, cUnit, r.cf)}
                    </span>
                    {r.barcode && (
                      <span>
                        {t('Barcode')}: <bdi dir="ltr">{r.barcode}</bdi>
                      </span>
                    )}
                  </div>
                )}

                {/* Product definition fields (full set for new; barcode fill-in for existing) */}
                {(r.isNew || !r.barcode) && (
                <div className="flex flex-wrap items-end gap-2">
                  {r.isNew && (
                    <>
                      <div className="space-y-1">
                        <Label className="text-xs text-muted-foreground">{t('Generic Name')}</Label>
                        <Input value={r.genericName}
                          onChange={(e) => update(r._key, { genericName: e.target.value })}
                          className="h-8 w-36" placeholder={t('Optional')} />
                      </div>
                      <div className="space-y-1">
                        <Label className="text-xs text-muted-foreground">{t('Category')}</Label>
                        <Input list="qse-categories" value={r.category}
                          onChange={(e) => update(r._key, { category: e.target.value })}
                          className="h-8 w-36" placeholder={t('Optional')} />
                      </div>
                    </>
                  )}
                  <div className="space-y-1">
                    <Label className="text-xs text-muted-foreground">{t('Barcode')}</Label>
                    <Input value={r.barcode} dir="ltr"
                      onChange={(e) => update(r._key, { barcode: e.target.value })}
                      className="h-8 w-36" placeholder={t('Optional')} />
                  </div>
                  {r.isNew && (
                    <>
                      <div className="space-y-1">
                        <Label className="text-xs text-muted-foreground">{t('Base Unit')}</Label>
                        <UnitInput value={r.parentUnit}
                          onChange={(unit) => update(r._key, { parentUnit: unit })}
                          className="h-8 w-24" placeholder={t('Box')} />
                      </div>
                      <div className="space-y-1">
                        <Label className="text-xs text-muted-foreground">{t('Small Unit')}</Label>
                        <UnitInput value={r.childUnit}
                          onChange={(unit) => update(r._key, { childUnit: unit, ...(unit ? {} : { cf: 1 }) })}
                          className="h-8 w-24" placeholder={t('Optional')} />
                      </div>
                      <div className="space-y-1">
                        <Label className="text-xs text-muted-foreground">{t('Conv Factor')}</Label>
                        <Input type="number" min={1} value={r.childUnit ? (r.cf || '') : ''}
                          onChange={(e) => update(r._key, { cf: Math.max(1, Math.round(Number(e.target.value) || 1)) })}
                          disabled={!r.childUnit} className="h-8 w-20" placeholder="1" />
                      </div>
                      <div className="space-y-1">
                        <Label className="text-xs text-muted-foreground">{t('Min Stock Level')}</Label>
                        <Input type="number" min={0} value={r.minStock || ''}
                          onChange={(e) => update(r._key, { minStock: Math.max(0, Math.round(Number(e.target.value) || 0)) })}
                          className="h-8 w-20" placeholder="0" />
                      </div>
                      <div className="space-y-1 flex-1 min-w-48">
                        <Label className="text-xs text-muted-foreground">{t('Usage Instructions')}</Label>
                        <Input value={r.usageInstructions}
                          onChange={(e) => update(r._key, { usageInstructions: e.target.value })}
                          className="h-8" placeholder={t('e.g. 3 times daily')} />
                      </div>
                    </>
                  )}
                </div>
                )}

                {/* Batch fields: quantity | costs + margin + prices | expiry + batch # */}
                <div className="flex flex-wrap items-end gap-x-4 gap-y-2">
                  <div className="space-y-1">
                    <Label className="text-xs text-muted-foreground">{t('Quantity')}</Label>
                    <QtyInput compact cf={r.cf} parentUnit={r.parentUnit} childUnit={r.childUnit}
                      valueBase={r.qtyBase} onChangeBase={(b) => update(r._key, { qtyBase: b })} />
                  </div>
                  <div className="flex flex-wrap items-end gap-2 border-s ps-4">
                  <div className="space-y-1">
                    <Label className="text-xs text-muted-foreground">{t('Cost')}/{pUnit}</Label>
                    <Input type="number" min={0} step={0.001} value={cost || ''}
                      onChange={(e) => enter('cost', Math.max(0, parseCost(e.target.value)))}
                      className="h-8 w-24" placeholder="0" />
                  </div>
                  {hasSmall && (
                    <div className="space-y-1">
                      <Label className="text-xs text-muted-foreground">{t('Cost')}/{cUnit}</Label>
                      <Input type="number" min={0} step={0.001} value={unitCost || ''}
                        onChange={(e) => enter('unitCost', Math.max(0, parseCost(e.target.value)))}
                        className="h-8 w-24" placeholder={t('auto')} />
                    </div>
                  )}
                  <div className="space-y-1">
                    <Label className="text-xs text-muted-foreground">{t('Margin')} %</Label>
                    <MarkupInput className="h-8 w-20 text-end" cost={cost} price={price} onPrice={(p) => enter('price', p)} />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs text-muted-foreground">{t('Sell')}/{pUnit}</Label>
                    <Input type="number" min={0} value={price || ''}
                      onChange={(e) => enter('price', Math.max(0, Math.round(Number(e.target.value) || 0)))}
                      className="h-8 w-24" placeholder={t('auto')} />
                  </div>
                  {hasSmall && (
                    <div className="space-y-1">
                      <Label className="text-xs text-muted-foreground">{t('Sell')}/{cUnit}</Label>
                      <Input type="number" min={0} value={unitPrice || ''}
                        onChange={(e) => enter('unitPrice', Math.max(0, Math.round(Number(e.target.value) || 0)))}
                        className="h-8 w-24" placeholder={t('auto')} />
                    </div>
                  )}
                  </div>
                  <div className="flex flex-wrap items-end gap-2 border-s ps-4">
                  <div className="space-y-1">
                    <Label className="text-xs text-muted-foreground">{t('Expiry Date')}</Label>
                    <ExpiryInput value={r.expiry} onChange={(expiry) => update(r._key, { expiry })} className="h-8 w-24" aria-label={t('Expiry Date')} />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs text-muted-foreground">{t('Batch #')}</Label>
                    <Input value={r.batchNumber} dir="ltr"
                      onChange={(e) => update(r._key, { batchNumber: e.target.value })}
                      className="h-8 w-40" placeholder={t('Optional')} />
                  </div>
                  </div>
                </div>

                {/* Summary line: quantity, margin, line total */}
                {(r.qtyBase > 0 || cost > 0) && (
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
                    {r.qtyBase > 0 && (
                      <span className="text-muted-foreground">
                        {t('Total')}: {formatQuantity(r.qtyBase, pUnit, cUnit, r.cf)}
                      </span>
                    )}
                    {cost > 0 && price > 0 && <MarginNote cost={cost} price={price} usual={defaultMarkup} />}
                    {r.qtyBase > 0 && cost > 0 && (
                      <span className="font-medium">
                        {t('Line Total')}: {formatCurrency(lineTotal(r.qtyBase / r.cf, cost))}
                      </span>
                    )}
                  </div>
                )}
                {err && <p className="text-xs text-destructive">{err}</p>}
              </CardContent>
            </Card>
          );
        })}
      </div>

      <datalist id="qse-categories">
        {categories.map((c) => <option key={c} value={c} />)}
      </datalist>

      {/* Bottom save bar for long lists */}
      {rows.length > 1 && (
        <div className="flex items-center justify-end gap-3">
          {grandTotal > 0 && (
            <span className="text-sm text-muted-foreground">
              {t('Total')}: <span className="font-medium text-foreground">{formatCurrency(grandTotal)}</span>
            </span>
          )}
          <Button onClick={handleSave} disabled={!canSave}>
            {saving && <Loader2 className="me-1.5 h-4 w-4 animate-spin" />}
            {t('Save All')}
          </Button>
        </div>
      )}
    </div>
  );
}

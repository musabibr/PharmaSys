import { memo, useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Loader2, Plus, Search } from 'lucide-react';
import type { Product, PurchaseMatchContext } from '@/api/types';
import { useApiCall } from '@/api/hooks';
import { usePermission } from '@/hooks/usePermission';
import { cn, formatCost, formatDate, formatQuantity, pageOf } from '@/lib/utils';
import { loadProducts } from '@/stores/products.store';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Combobox, type ComboboxOption } from '@/components/ui/combobox';
import { PageTurner } from '@/components/ui/data-pagination';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ProductForm } from '@/components/inventory/ProductForm';
import type { MatchPick } from '../../../core/common/purchase-match';
import type { MatchedItem } from './lines';
import { decide, matchedProduct, pickWithUnits, productsToChoose, unitsOf, type MatchRules } from './match';
import { MatchToolbar, PriceCells, ReceivedCell, UnitCells, UnitsChangeRow } from './MatchColumns';
import { RoundingRulesDialog } from './RoundingRules';
import type { InvoiceLines } from './useInvoiceLines';

const ROWS = 10;
const COLUMNS = 12;

/** Which product each line is, and what is decided about its units, quantity and prices. */
export function MatchStep({ invoice }: { invoice: InvoiceLines }) {
  const { t } = useTranslation();
  const canChangeUnits = usePermission('inventory.products.manage');
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [searchFor, setSearchFor] = useState<MatchedItem | null>(null);
  const [addingProduct, setAddingProduct] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);

  const toggle = useCallback((key: string) => setSelected(prev => {
    const next = new Set(prev);
    if (!next.delete(key)) next.add(key);
    return next;
  }), []);

  if (invoice.matching) {
    return (
      <div className="flex items-center justify-center py-12 gap-2">
        <Loader2 className="h-5 w-5 animate-spin text-primary" />
        <span className="text-sm text-muted-foreground">{t('Checking products...')}</span>
      </div>
    );
  }

  const { matched, summary, known, rules } = invoice;
  const { rows, first, page, pages } = pageOf(matched, invoice.matchPage, ROWS);
  // Only new products take a category here; a line matched to a product meanwhile no longer counts as selected.
  const newKeys = matched.filter(line => line.matchType === 'new').map(line => line._key);
  const selectedNew = newKeys.filter(key => selected.has(key));

  return (
    <>
      <p className="text-sm text-muted-foreground">
        {t('The system checked each product against the database.')}
      </p>

      <MatchToolbar
        markup={invoice.markup}
        onMarkup={invoice.setMarkup}
        rounding={invoice.rounding}
        onOpenRules={() => setRulesOpen(true)}
        canChangeUnits={canChangeUnits}
        onUnits={invoice.setAllUnits}
        onPrices={invoice.setAllPrices}
        summary={summary}
      />

      {newKeys.length > 0 && (
        <BulkCategory count={selectedNew.length} options={invoice.categories} onApply={name => invoice.setCategory(selectedNew, name)} />
      )}

      <div className="flex items-center gap-2">
        <Button variant="outline" size="sm" onClick={() => setAddingProduct(true)} className="gap-1">
          <Plus className="h-3.5 w-3.5" />
          {t('Add New Product')}
        </Button>
        {newKeys.length > 0 && (
          <span className="text-xs text-muted-foreground">
            {t('{{count}} new products will be created', { count: newKeys.length })}
          </span>
        )}
      </div>

      <div className="rounded-md border overflow-x-auto">
        <Table className="sticky-col">
          <TableHeader>
            <TableRow className="bg-muted/50">
              <TableHead className="min-w-[13rem]">
                <div className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    className="h-3.5 w-3.5 rounded border-input accent-primary"
                    aria-label={t('Select all new products')}
                    checked={newKeys.length > 0 && selectedNew.length === newKeys.length}
                    onChange={e => setSelected(new Set(e.target.checked ? newKeys : []))}
                  />
                  <span className="w-5">#</span>
                  <span>{t('Invoice Name')}</span>
                </div>
              </TableHead>
              <TableHead>{t('Status')}</TableHead>
              <TableHead className="min-w-[10rem]">{t('Matched Product')}</TableHead>
              <TableHead className="min-w-[9rem]">{t('Category')}</TableHead>
              <TableHead>{t('Base unit')}</TableHead>
              <TableHead>{t('Small unit')}</TableHead>
              <TableHead>{t('Conv.')}</TableHead>
              <TableHead>{t('Quantity')}</TableHead>
              <TableHead>{t('Sell (base)')}</TableHead>
              <TableHead>{t('Sell (small)')}</TableHead>
              <TableHead>{t('Markup')}</TableHead>
              <TableHead className="w-12">{t('Actions')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((line, i) => (
              <MatchRow
                key={line._key}
                line={line}
                number={first + i + 1}
                product={matchedProduct(line, known)}
                rules={rules}
                parked={invoice.parkedKeys.has(line._key)}
                selected={selected.has(line._key)}
                categories={invoice.categories}
                canChangeUnits={canChangeUnits}
                onPick={invoice.setPick}
                onCategory={invoice.setCategory}
                onSelect={toggle}
                onSearch={setSearchFor}
              />
            ))}
          </TableBody>
        </Table>
      </div>

      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3 text-sm">
          <Badge variant="default">{summary.existing} {t('Existing — new batch')}</Badge>
          <Badge variant="success">{summary.created} {t('New — product + batch')}</Badge>
        </div>
        <PageTurner page={page} pages={pages} onPageChange={invoice.setMatchPage} />
      </div>

      {searchFor && (
        <ProductSearch
          line={searchFor}
          onClose={() => setSearchFor(null)}
          onChoose={product => {
            invoice.setMatch(searchFor._key, product);
            setSearchFor(null);
          }}
        />
      )}
      {addingProduct && <ProductForm open onOpenChange={setAddingProduct} product={null} onSaved={() => void invoice.productAdded()} />}
      {rulesOpen && <RoundingRulesDialog open onOpenChange={setRulesOpen} startFrom={invoice.rounding.packRule} />}
    </>
  );
}

// ─── A line ────────────────────────────────────────────────────────────────

interface MatchRowProps {
  line: MatchedItem;
  number: number;
  /** The matched product today, once it is looked up. */
  product: PurchaseMatchContext | undefined;
  rules: MatchRules;
  parked: boolean;
  selected: boolean;
  categories: ComboboxOption[];
  canChangeUnits: boolean;
  onPick: (key: string, pick: MatchPick) => void;
  onCategory: (keys: string[], name: string) => void;
  onSelect: (key: string) => void;
  onSearch: (line: MatchedItem) => void;
}

/** One line and its product. Drawn again only when something about it changes. */
const MatchRow = memo(function MatchRow({ line, number, product, rules, parked, selected, categories, canChangeUnits, onPick, onCategory, onSelect, onSearch }: MatchRowProps) {
  const { t } = useTranslation();
  const existing = line.matchType === 'existing';
  const decision = decide(line, product, rules);
  const change = (patch: Partial<MatchPick>) => { if (decision) onPick(line._key, { ...decision.pick, ...patch }); };
  return (
    <>
      <TableRow className={cn(parked && 'opacity-50')}>
        <TableCell className="align-top">
          <div className="flex items-start gap-2">
            {existing ? <span className="block h-3.5 w-3.5 shrink-0" /> : (
              <input type="checkbox" className="mt-0.5 h-3.5 w-3.5 shrink-0 rounded border-input accent-primary" checked={selected} onChange={() => onSelect(line._key)} />
            )}
            <span className="w-5 shrink-0 text-xs text-muted-foreground">{number}</span>
            <div className="min-w-0">
              <span className="block text-sm font-medium" dir="auto">{line.name}</span>
              {line.genericName && <span className="block text-xs text-muted-foreground">{line.genericName}</span>}
              {parked && <Badge variant="outline" className="mt-0.5 text-[10px]">{t('Parked')}</Badge>}
            </div>
          </div>
        </TableCell>
        <TableCell className="align-top">
          <Badge variant={existing ? 'default' : 'success'} className="text-xs">{existing ? t('Existing') : t('New')}</Badge>
        </TableCell>
        <TableCell className="align-top">
          {existing ? (
            <>
              <span className="text-sm" dir="auto">{line.matchedProductName}</span>
              {product && (
                <span className="mt-0.5 block text-[11px] text-muted-foreground">
                  {t('In stock')}: <bdi>{formatQuantity(product.stock_base, product.parent_unit, product.child_unit ?? '', product.conversion_factor)}</bdi>
                </span>
              )}
              {product && product.last_cost_parent !== null && (
                <span className="block text-[11px] text-muted-foreground" title={product.last_cost_supplier ?? undefined}>
                  {t('Last cost')}: <bdi>{formatCost(product.last_cost_parent)}</bdi>{product.last_cost_date ? <> · <bdi className="whitespace-nowrap">{formatDate(product.last_cost_date)}</bdi></> : null}
                </span>
              )}
            </>
          ) : <span className="text-xs text-muted-foreground">—</span>}
        </TableCell>
        <TableCell className="align-top">
          {existing ? <span className="text-sm text-muted-foreground">{line.categoryName || '—'}</span> : (
            <Combobox
              value={line.categoryName} onValueChange={name => onCategory([line._key], name)} options={categories}
              placeholder={t('Select category')} searchPlaceholder={t('Search categories...')} emptyText={t('No categories found')}
              className="h-8 text-xs"
            />
          )}
        </TableCell>
        {decision ? (
          <>
            <UnitCells
              pick={decision.pick} invoice={unitsOf(line)} now={decision.now} canChange={canChangeUnits}
              onUnits={patch => onPick(line._key, pickWithUnits(decision.pick, patch, line, product))}
            />
            <ReceivedCell
              pick={decision.pick} result={decision.result} invoice={unitsOf(line)} invoiceQty={line.quantity} invoiceCost={line.costPerParent}
              onCountsIn={countsIn => change({ countsIn, countsInReason: 'user' })}
            />
            <PriceCells
              pick={decision.pick} result={decision.result} isExisting={existing} todayIsLast={product?.price_source === 'last'}
              defaultMarkup={rules.markupPct} onPick={change}
            />
          </>
        ) : (
          <TableCell colSpan={7} className="align-top text-xs text-muted-foreground">
            <Loader2 className="me-1 inline h-3.5 w-3.5 animate-spin" />{t('Loading product details...')}
          </TableCell>
        )}
        <TableCell className="align-top">
          <Button variant="ghost" size="icon" className="h-7 w-7" title={t('Search Product')} onClick={() => onSearch(line)}>
            <Search className="h-3.5 w-3.5" />
          </Button>
        </TableCell>
      </TableRow>
      {decision?.now && decision.result.unitsChange && (
        <UnitsChangeRow
          colSpan={COLUMNS} productName={line.matchedProductName} pick={decision.pick} result={decision.result} now={decision.now}
          onRescale={rescale => change({ rescale, rescaleByUser: true })}
        />
      )}
    </>
  );
});

// ─── Around the table ──────────────────────────────────────────────────────

/** One category for all selected new products, from the list or a new one. */
function BulkCategory({ count, options, onApply }: { count: number; options: ComboboxOption[]; onApply: (name: string) => void }) {
  const { t } = useTranslation();
  const [chosen, setChosen] = useState('');
  const [typed, setTyped] = useState('');
  const apply = (name: string) => {
    setChosen(name);
    onApply(name);
  };
  return (
    <div className="flex items-center gap-2 rounded-lg border bg-muted/50 px-3 py-2 flex-wrap">
      <Label className="text-xs whitespace-nowrap">
        {t('Set category for selected items')}
        {count > 0 && <Badge variant="secondary" className="ms-1 text-[10px] px-1.5 py-0">{count} {t('selected')}</Badge>}:
      </Label>
      <Combobox
        value={chosen} disabled={count === 0} onValueChange={apply} options={options}
        placeholder={t('Select category')} searchPlaceholder={t('Search categories...')} emptyText={t('No categories found')}
        className="h-8 w-[200px] text-xs"
      />
      <div className="flex items-center gap-1">
        <Input value={typed} onChange={e => setTyped(e.target.value)} placeholder={t('New category')} className="h-8 w-[150px] text-xs" />
        <Button variant="outline" size="sm" className="h-8" disabled={!typed.trim() || count === 0} onClick={() => { apply(typed.trim()); setTyped(''); }}>
          <Plus className="h-3 w-3" />
        </Button>
      </div>
    </div>
  );
}

/** Chooses the product a line is, or a new one. */
function ProductSearch({ line, onClose, onChoose }: { line: MatchedItem; onClose: () => void; onChoose: (product: Product | undefined) => void }) {
  const { t } = useTranslation();
  const { data: products } = useApiCall(() => loadProducts(), []);
  const [query, setQuery] = useState(line.matchType === 'new' ? line.name : '');
  const found = productsToChoose(products ?? [], query, 15);
  return (
    <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{t('Search Product')}</DialogTitle>
          <DialogDescription>{t('Search for an existing product or create as new')}</DialogDescription>
        </DialogHeader>
        <Input value={query} onChange={e => setQuery(e.target.value)} placeholder={t('Search products...')} autoFocus className="h-9" />
        <div className="max-h-64 overflow-y-auto space-y-0.5">
          {found.map(p => (
            <button key={p.id} type="button" className="w-full text-start px-3 py-2 hover:bg-accent rounded-md text-sm flex items-center justify-between" onClick={() => onChoose(p)}>
              <span>{p.name}</span>
              {p.category_name && <span className="text-xs text-muted-foreground">{p.category_name}</span>}
            </button>
          ))}
          {products && query && found.length === 0 && (
            <p className="text-sm text-muted-foreground text-center py-3">
              {t('No match found — will create new product')}
            </p>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={() => onChoose(undefined)}>{t('Create as new product')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

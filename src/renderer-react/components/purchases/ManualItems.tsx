import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pencil, Plus, Search, Trash2 } from 'lucide-react';
import { useApiCall } from '@/api/hooks';
import type { Product } from '@/api/types';
import { nextBatchNumber } from '@/lib/batch-number';
import { cn, formatCost, formatCurrency, unitLabel } from '@/lib/utils';
import { loadProducts } from '@/stores/products.store';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import type { ComboboxOption } from '@/components/ui/combobox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { lineTotal } from '../../../core/common/purchase-lines';
import { productFinder } from '../../../core/common/purchase-match';
import { LineDialog } from './LineDialog';
import { isComplete, linesTotal, newLine, productDetails, typedLine, type ImportItem, type MatchedItem } from './lines';
import { searchProducts } from './match';

interface ManualItemsProps {
  mode: 'items' | 'total';
  onMode: (mode: 'items' | 'total') => void;
  items: MatchedItem[];
  onItems: (change: (items: MatchedItem[]) => MatchedItem[]) => void;
  total: number;
  onTotal: (total: number) => void;
  categories: ComboboxOption[];
}

/** What was bought, typed by hand: item by item, or just the total. */
export function ManualItems({ mode, onMode, items, onItems, total, onTotal, categories }: ManualItemsProps) {
  const { t } = useTranslation();
  return (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between">
          <CardTitle>{t('Items')}</CardTitle>
          <div className="flex items-center gap-1 rounded-md border p-0.5">
            {([['items', t('Add Items')], ['total', t('Total Only')]] as const).map(([id, label]) => (
              <button
                key={id}
                type="button"
                className={cn('px-3 py-1 text-xs rounded-sm transition-colors', mode === id ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground')}
                onClick={() => onMode(id)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {mode === 'items' ? <TypedLines items={items} onItems={onItems} categories={categories} /> : (
          <div className="space-y-1.5">
            <Label htmlFor="items-total-input">
              {t('Invoice Total')} (SDG) <span className="text-destructive">*</span>
            </Label>
            <Input
              id="items-total-input" type="number" step="1" min="1" placeholder="0" autoFocus className="text-base"
              value={total || ''} onChange={e => onTotal(Math.round(Number(e.target.value) || 0))}
            />
            <p className="text-xs text-muted-foreground">{t('or switch to "Add Items" to enter line items')}</p>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function TypedLines({ items, onItems, categories }: Pick<ManualItemsProps, 'items' | 'onItems' | 'categories'>) {
  const { t } = useTranslation();
  const { data } = useApiCall(() => loadProducts(), []);
  const products = useMemo(() => data ?? [], [data]);
  const finder = useMemo(() => productFinder(products), [products]);
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<ImportItem | null>(null);
  const isNew = !!editing && !items.some(item => item._key === editing._key);
  const text = query.trim();
  const found = text.length >= 2 ? searchProducts(products, text, 8) : [];

  /** Opens the form for one more line: a batch of a product, or of something new. */
  function add(product: Partial<Product> = {}) {
    setEditing(newLine({ ...productDetails(product), quantity: 1, batchNumber: nextBatchNumber() }));
    setQuery('');
  }

  /** The product with the line's barcode or name gets the batch. */
  function save(line: ImportItem) {
    const typed = typedLine(line, finder.exact(line));
    onItems(prev => (isNew ? [...prev, typed] : prev.map(item => (item._key === typed._key ? typed : item))));
    setEditing(null);
  }

  return (
    <>
      <div className="relative">
        <div className="flex items-center gap-2">
          <div className="relative flex-1">
            <Search className="absolute start-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input value={query} onChange={e => setQuery(e.target.value)} placeholder={t('Search existing products...')} className="ps-9" />
          </div>
          <Button size="sm" className="gap-1 shrink-0" onClick={() => add()}>
            <Plus className="h-3.5 w-3.5" />
            {t('Add Item')}
          </Button>
        </div>
        {text.length >= 2 && (
          <div className="absolute z-10 mt-1 w-full rounded-md border bg-popover shadow-md">
            {found.length > 0 ? (
              <div className="max-h-48 overflow-y-auto p-1">
                {found.map(p => (
                  <button key={p.id} type="button" className="w-full flex items-center justify-between text-start px-3 py-2 text-sm hover:bg-accent rounded-sm" onClick={() => add(p)}>
                    <div>
                      <span className="font-medium">{p.name}</span>
                      {p.generic_name && <span className="text-xs text-muted-foreground ms-2">({p.generic_name})</span>}
                    </div>
                    {(p.selling_price ?? 0) > 0 && <span className="text-xs text-muted-foreground">{formatCurrency(p.selling_price!)}</span>}
                  </button>
                ))}
              </div>
            ) : (
              <div className="p-3 text-center space-y-1">
                <p className="text-sm text-muted-foreground">{t('No products found')}</p>
                <Button variant="link" size="sm" className="gap-1" onClick={() => add({ name: text })}>
                  <Plus className="h-3 w-3" />
                  {t('Add "{{name}}" as new item', { name: text })}
                </Button>
              </div>
            )}
          </div>
        )}
      </div>

      {items.length > 0 ? (
        <>
          <div className="space-y-2">
            {items.map((item, i) => (
              <TypedLine
                key={item._key} item={item} number={i + 1}
                onEdit={() => setEditing(item)}
                onRemove={() => onItems(prev => prev.filter(other => other._key !== item._key))}
              />
            ))}
          </div>
          <div className="flex justify-end">
            <div className="text-sm">
              <span className="text-muted-foreground">{t('Items Total')}: </span>
              <span className="font-semibold text-base">{formatCurrency(linesTotal(items))}</span>
              <span className="text-xs text-muted-foreground ms-1">({items.length} {items.length === 1 ? t('item') : t('items')})</span>
            </div>
          </div>
        </>
      ) : (
        <div className="flex flex-col items-center justify-center py-8 text-center">
          <Search className="h-8 w-8 text-muted-foreground/40 mb-2" />
          <p className="text-sm text-muted-foreground">{t('Search for products above to add items')}</p>
          <p className="text-xs text-muted-foreground mt-1">{t('or switch to "Total Only" for a quick entry')}</p>
        </div>
      )}

      <LineDialog line={editing} title={isNew ? t('Add Item') : t('Edit Item')} categories={categories} finder={finder} onClose={() => setEditing(null)} onSave={save} />
    </>
  );
}

function TypedLine({ item, number, onEdit, onRemove }: { item: MatchedItem; number: number; onEdit: () => void; onRemove: () => void }) {
  const { t } = useTranslation();
  return (
    <div
      className={cn('flex items-center gap-3 rounded-md border p-3 cursor-pointer hover:bg-accent/50 transition-colors', !isComplete(item) && 'border-destructive/50 bg-destructive/5')}
      onClick={onEdit}
    >
      <span className="text-xs text-muted-foreground w-5 shrink-0">{number}</span>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2">
          <span className="text-sm font-medium truncate">{item.name || t('Unnamed')}</span>
          <Badge variant={item.matchedProductId ? 'outline' : 'secondary'} className="text-[10px] shrink-0">{item.matchedProductId ? t('Existing') : t('New')}</Badge>
        </div>
        <div className="flex items-center gap-3 mt-0.5 text-xs text-muted-foreground">
          <span>{t('Qty')}: {item.quantity}</span>
          <span>{t('Cost')}: {formatCost(item.costPerParent)}</span>
          <span>{t('Sell')}: {formatCurrency(item.sellPrice)}</span>
          {item.childUnit && <span>1 {unitLabel(item.parentUnit)} = {item.convFactor} {unitLabel(item.childUnit)}</span>}
          {item.expiryDate && <span>{t('Exp')}: {item.expiryDate}</span>}
          {item.batchNumber && <span>{t('Batch')}: {item.batchNumber}</span>}
        </div>
      </div>
      <span className="text-sm font-semibold tabular-nums shrink-0">{formatCurrency(lineTotal(item.quantity, item.costPerParent))}</span>
      <div className="flex items-center gap-1 shrink-0">
        <Button variant="ghost" size="icon" className="h-7 w-7 text-muted-foreground" onClick={e => { e.stopPropagation(); onEdit(); }}>
          <Pencil className="h-3.5 w-3.5" />
        </Button>
        <Button variant="ghost" size="icon" className="h-7 w-7 text-muted-foreground hover:text-destructive" onClick={e => { e.stopPropagation(); onRemove(); }}>
          <Trash2 className="h-3.5 w-3.5" />
        </Button>
      </div>
    </div>
  );
}

import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, FileSpreadsheet } from 'lucide-react';
import { useNumberSetting } from '@/stores/settings.store';
import { cn, formatCost, formatCurrency, formatExpiryMMYY, formatQuantity, isolated, pageOf } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { PageTurner } from '@/components/ui/data-pagination';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { nameKey } from '../../../core/common/purchase-match';
import { ACTION_LABELS } from './ImportOptions';
import { addsStock, baseQuantity, errorsOf, isImported, isOpen, priceConflicts, sellingPrice, type ImportAction, type ImportRow } from './import-rows';

const PAGE_SIZE = 15;

interface ImportPreviewProps {
  fileName: string;
  rows: ImportRow[];
  /** Change the rows `which` picks. */
  onChange: (which: (row: ImportRow) => boolean, change: Partial<Pick<ImportRow, 'selected' | 'action'>>) => void;
  /** Say whether the rows `which` picks are the products they look like; null asks again. */
  onAnswer: (which: (row: ImportRow) => boolean, isAlike: boolean | null) => void;
  canUpdate: boolean;
}

/** The rows of a file before they are imported: what will happen to each, and what is wrong with it. */
export function ImportPreview({ fileName, rows, onChange, onAnswer, canUpdate }: ImportPreviewProps) {
  const { t } = useTranslation();
  const usualMarkup = useNumberSetting('default_markup_percent');
  const [currentPage, setCurrentPage] = useState(1);
  const [filter, setFilter] = useState<'check' | 'alike' | null>(null);

  const { valid, imported, existing, conflicts, toCheck, alike, unusedPrice } = useMemo(() => {
    const imported = rows.filter(isImported);
    const conflicts = priceConflicts(rows);
    return {
      valid: rows.filter(row => errorsOf(row).length === 0),
      imported,
      existing: rows.filter(row => row.product),
      conflicts,
      toCheck: rows.filter(row => errorsOf(row).length > 0 || conflicts.has(row.number)),
      alike: rows.filter(row => row.alike),
      unusedPrice: imported.some(row => row.sellPrice > 0 && !sellingPrice(row, 0)),
    };
  }, [rows]);
  const open = alike.filter(isOpen).length;
  const filtered = filter === 'check' && toCheck.length > 0;
  const { rows: shown, page, pages } = pageOf(filtered ? toCheck : filter === 'alike' ? alike : rows, currentPage, PAGE_SIZE);
  const show = (next: typeof filter) => { setFilter(next); setCurrentPage(1); };
  const commonAction = existing.every(row => row.action === existing[0].action) ? existing[0]?.action : undefined;

  return (
    <>
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        <Badge variant="outline"><FileSpreadsheet className="me-1 h-3 w-3" />{fileName}</Badge>
        <Badge variant="secondary">{t('Rows')}: {rows.length}</Badge>
        <Badge variant="secondary">{t('Existing products')}: {existing.length}</Badge>
        {toCheck.length > 0 && (
          <Button
            variant="outline"
            size="sm"
            className={cn('h-7 text-xs', valid.length < rows.length ? 'text-destructive' : 'text-warning')}
            onClick={() => show(filtered ? null : 'check')}
          >
            <AlertTriangle className="me-1 h-3 w-3" />
            {filtered ? t('Show all rows') : t('Show rows to check: {{n}}', { n: toCheck.length })}
          </Button>
        )}
        {canUpdate && existing.length > 0 && (
          <div className="ms-auto flex items-center gap-2 text-xs text-muted-foreground">
            {t('All existing products')}:
            <ActionSelect className="w-52" label={t('All existing products')} value={commonAction} onChange={action => onChange(row => !!row.product, { action })} />
          </div>
        )}
      </div>

      {alike.length > 0 && (
        <div className="flex shrink-0 flex-wrap items-center gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm">
          <span className="min-w-60 flex-1">
            {open > 0
              ? <><span className="font-medium">{t('Rows that look like products you have, written in another way: {{n}}', { n: open })}</span> {t('Are they the same?')}</>
              : t('Rows that look like products you have are all decided.')}
          </span>
          <Button size="sm" variant="outline" className="h-7" onClick={() => show(filter === 'alike' ? null : 'alike')}>{filter === 'alike' ? t('Show all rows') : t('Check them')}</Button>
          {open > 0 && (
            <>
              <Button size="sm" variant="outline" className="h-7" onClick={() => onAnswer(isOpen, true)}>{t('All are the same')}</Button>
              <Button size="sm" variant="outline" className="h-7" onClick={() => onAnswer(isOpen, false)}>{t('All are new products')}</Button>
            </>
          )}
        </div>
      )}

      <ScrollArea className="min-h-0 flex-1 rounded-md border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-10">
                <input
                  type="checkbox"
                  className="h-4 w-4 accent-primary"
                  aria-label={t('Select all')}
                  checked={imported.length > 0 && imported.length === valid.length}
                  disabled={valid.length === 0}
                  onChange={e => onChange(() => true, { selected: e.target.checked })}
                />
              </TableHead>
              <TableHead className="w-12">{t('Row')}</TableHead>
              <TableHead>{t('Product Name')}</TableHead>
              <TableHead className="w-48">{t('Action')}</TableHead>
              <TableHead>{t('Batch #')}</TableHead>
              <TableHead>{t('Expiry Date')}</TableHead>
              <TableHead className="text-end">{t('Qty')}</TableHead>
              <TableHead className="text-end">{t('Cost')}</TableHead>
              <TableHead className="text-end">{t('Sell')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.map(row => {
              const errors = errorsOf(row);
              const stocked = addsStock(row);
              const price = sellingPrice(row, usualMarkup);
              return (
                <TableRow key={row.number} className={cn(errors.length > 0 ? 'bg-destructive/5' : !row.selected && 'opacity-50')}>
                  <TableCell>
                    <input
                      type="checkbox"
                      className="h-4 w-4 accent-primary"
                      aria-label={t('Import row {{n}}', { n: row.number })}
                      checked={isImported(row)}
                      disabled={errors.length > 0}
                      onChange={e => onChange(other => other === row, { selected: e.target.checked })}
                    />
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">{row.number}</TableCell>
                  <TableCell className="max-w-72">
                    <span className="font-medium">{row.name || '—'}</span>
                    {row.alike && <AlikeAnswer row={row} onAnswer={isAlike => onAnswer(other => other === row, isAlike)} />}
                    {row.product && !row.isAlike && nameKey(row.product.name) !== nameKey(row.name) && (
                      <span className="block text-xs text-muted-foreground">{t('Same barcode as {{name}}', { name: row.product.name })}</span>
                    )}
                    {errors.map(error => <span key={error} className="block text-xs text-destructive">{error}</span>)}
                    {conflicts.has(row.number) && (
                      <span className="block text-xs text-warning">{t('Other rows have another price for this product. The last one counts.')}</span>
                    )}
                  </TableCell>
                  <TableCell className="text-xs">
                    {!row.product ? t('New product') : canUpdate
                      ? <ActionSelect label={t('Action')} value={row.action} onChange={action => onChange(other => other === row, { action })} />
                      : t(ACTION_LABELS.stock)}
                  </TableCell>
                  <TableCell className="text-xs">{(stocked && row.batchNumber) || '—'}</TableCell>
                  <TableCell className="text-xs">{(stocked && (formatExpiryMMYY(row.expiryDate) || row.expiryDate)) || '—'}</TableCell>
                  <TableCell className="text-end text-xs tabular-nums">
                    {stocked ? formatQuantity(baseQuantity(row), row.units.parentUnit, row.units.childUnit, row.units.convFactor) : '—'}
                  </TableCell>
                  <TableCell className="text-end text-xs tabular-nums">{stocked ? formatCost(row.cost) : '—'}</TableCell>
                  <TableCell className="text-end text-xs tabular-nums">{price ? formatCurrency(price) : '—'}</TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </ScrollArea>

      {unusedPrice && (
        <p className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
          {t('Prices belong to stock: those of rows without a quantity are only used to update products in stock.')}
        </p>
      )}
      <PageTurner page={page} pages={pages} onPageChange={setCurrentPage} className="shrink-0 justify-center" />
    </>
  );
}

/** Whether the row is the product it looks like: the question, or what was said. */
function AlikeAnswer({ row: { alike, isAlike }, onAnswer }: { row: ImportRow; onAnswer: (isAlike: boolean | null) => void }) {
  const { t } = useTranslation();
  const name = isolated(alike!.product.name);
  if (isAlike !== null) {
    return (
      <span className="block text-xs text-muted-foreground">
        {isAlike ? t('The goods go to {{name}}', { name }) : t('Another product than {{name}}', { name })}{' '}
        <button type="button" className="text-foreground underline" onClick={() => onAnswer(null)}>{t('Change the answer')}</button>
      </span>
    );
  }
  return (
    <span className="mt-1 block space-y-1 rounded border border-amber-500/40 bg-amber-500/10 p-1.5 text-xs">
      <span className="block">{t('Is it this product?')} <bdi className="font-medium">{alike!.product.name}</bdi></span>
      <span className="flex flex-wrap gap-1.5">
        <Button size="sm" className="h-6 px-2 text-xs" onClick={() => onAnswer(true)}>{t('Yes, use this one')}</Button>
        <Button size="sm" variant="outline" className="h-6 px-2 text-xs" onClick={() => onAnswer(false)}>{t('No, it is another product')}</Button>
      </span>
    </span>
  );
}

function ActionSelect({ value, onChange, label, className }: {
  /** Left out when the rows it is for differ. */
  value: ImportAction | undefined;
  onChange: (action: ImportAction) => void;
  label: string;
  className?: string;
}) {
  const { t } = useTranslation();
  return (
    <Select value={value ?? ''} onValueChange={v => onChange(v as ImportAction)}>
      <SelectTrigger className={cn('h-7 text-xs', className)} aria-label={label}><SelectValue placeholder={t('Select...')} /></SelectTrigger>
      <SelectContent>
        {(Object.keys(ACTION_LABELS) as ImportAction[]).map(action => <SelectItem key={action} value={action}>{t(ACTION_LABELS[action])}</SelectItem>)}
      </SelectContent>
    </Select>
  );
}

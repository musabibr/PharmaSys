import { memo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Bookmark, CheckCircle2, ChevronRight, Pencil, Plus, Trash2, XCircle } from 'lucide-react';
import { cn, formatCurrency, pageOf, parseCost } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Combobox, type ComboboxOption } from '@/components/ui/combobox';
import { PageTurner } from '@/components/ui/data-pagination';
import { Input } from '@/components/ui/input';
import { QtyInput } from '@/components/ui/qty-input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { priceFromMarkup } from '../../../core/common/purchase-match';
import { LineDialog } from './LineDialog';
import { badExpiry, changeCost, changeLine, isComplete, linesTotal, type ImportItem } from './lines';
import type { InvoiceLines } from './useInvoiceLines';

const ROWS = 10;

/** The lines as read from the invoice, to be checked and completed. */
export function ReviewStep({ invoice, canPark }: { invoice: InvoiceLines; canPark?: boolean }) {
  const { t } = useTranslation();
  const [editing, setEditing] = useState<ImportItem | null>(null);
  const { rows, first, page, pages } = pageOf(invoice.lines, invoice.reviewPage, ROWS);
  return (
    <>
      <p className="text-sm text-muted-foreground">
        {t('Review and fix the imported data. Fill any missing required fields.')}
      </p>

      <div className="rounded-md border overflow-x-auto">
        <Table className="w-max min-w-full sticky-col">
          <TableHeader>
            <TableRow className="bg-muted/50">
              <TableHead className="w-8 whitespace-nowrap">#</TableHead>
              <TableHead className="max-w-[15rem] whitespace-nowrap">{t('Name')}*</TableHead>
              <TableHead className="whitespace-nowrap">{t('Barcode')}</TableHead>
              <TableHead className="max-w-[15rem] whitespace-nowrap">{t('Generic Name')}</TableHead>
              <TableHead className="whitespace-nowrap">{t('Category')}</TableHead>
              <TableHead className="whitespace-nowrap">{t('Usage Instructions')}</TableHead>
              <TableHead className="whitespace-nowrap">{t('Expiry Date')}</TableHead>
              <TableHead className="whitespace-nowrap">{t('Base Unit')}</TableHead>
              <TableHead className="whitespace-nowrap">{t('Small Unit')}</TableHead>
              <TableHead className="whitespace-nowrap">{t('Conv')}</TableHead>
              <TableHead className="whitespace-nowrap">{t('Qty')}*</TableHead>
              <TableHead className="whitespace-nowrap">{t('Cost')}*</TableHead>
              <TableHead className="whitespace-nowrap">{t('Sell/Base')}*</TableHead>
              <TableHead className="whitespace-nowrap">{t('Sell/Small')}</TableHead>
              <TableHead className="w-8"></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((line, i) => (
              <ReviewRow
                key={line._key}
                line={line}
                number={first + i + 1}
                edited={invoice.editedKeys.has(line._key)}
                parked={invoice.parkedKeys.has(line._key)}
                usualMarkup={invoice.usualMarkup}
                categories={invoice.categories}
                onChange={invoice.changeOne}
                onEdit={setEditing}
                onRemove={invoice.removeLine}
                onPark={canPark ? invoice.togglePark : undefined}
              />
            ))}
          </TableBody>
        </Table>
      </div>

      <div className="flex items-center justify-between">
        <Button variant="outline" size="sm" onClick={invoice.addLine} className="gap-1">
          <Plus className="h-3.5 w-3.5" />
          {t('Add Row')}
        </Button>
        <PageTurner page={page} pages={pages} onPageChange={invoice.setReviewPage} />
      </div>

      <LineDialog
        line={editing}
        title={t('Edit Item')}
        categories={invoice.categories}
        onClose={() => setEditing(null)}
        onSave={line => {
          invoice.changeOne(line._key, () => line);
          invoice.markEdited(line._key);
          setEditing(null);
        }}
      />
    </>
  );
}

interface ReviewRowProps {
  line: ImportItem;
  number: number;
  edited: boolean;
  parked: boolean;
  usualMarkup: number;
  categories: ComboboxOption[];
  onChange: (key: string, change: (line: ImportItem) => ImportItem) => void;
  onEdit: (line: ImportItem) => void;
  onRemove: (key: string) => void;
  onPark?: (key: string) => void;
}

const MISSING = 'ring-1 ring-destructive';

/** One line with all its fields. It is drawn again only when something in it changes: a page has some 150 fields. */
const ReviewRow = memo(function ReviewRow({ line, number, edited, parked, usualMarkup, categories, onChange, onEdit, onRemove, onPark }: ReviewRowProps) {
  const { t } = useTranslation();
  const set = <K extends keyof ImportItem>(field: K, value: ImportItem[K]) => onChange(line._key, l => changeLine(l, field, value));
  const whole = (typed: string) => Math.round(Number(typed) || 0);
  return (
    <TableRow className={cn(!isComplete(line) && 'bg-destructive/5 border-s-2 border-s-destructive', parked && 'opacity-50')}>
      <TableCell className="text-muted-foreground text-xs">
        <button
          type="button"
          className={cn('inline-flex items-center gap-1 hover:text-primary', edited && 'text-emerald-600 font-semibold')}
          onClick={() => onEdit(line)}
          title={t('Edit item details')}
        >
          {edited && <CheckCircle2 className="h-3 w-3" />}
          {number}
          <Pencil className="h-3 w-3 opacity-40 hover:opacity-100" />
        </button>
      </TableCell>
      <TableCell className="max-w-[15rem]">
        <Input
          value={line.name} maxLength={60} placeholder={t('Product Name')}
          className={cn('h-8 text-xs min-w-[8rem]', !line.name.trim() && MISSING)}
          onChange={e => set('name', e.target.value)}
        />
      </TableCell>
      <TableCell className="whitespace-nowrap">
        <Input value={line.barcode} placeholder={t('e.g. 6001234567890')} className="h-8 text-xs w-32" onChange={e => set('barcode', e.target.value)} />
      </TableCell>
      <TableCell className="max-w-[15rem]">
        <Input value={line.genericName} maxLength={60} placeholder={t('Generic')} className="h-8 text-xs min-w-[6rem]" onChange={e => set('genericName', e.target.value)} />
      </TableCell>
      <TableCell>
        <CategoryField value={line.categoryName} options={categories} onChange={name => set('categoryName', name)} />
      </TableCell>
      <TableCell>
        <Input value={line.usageInstructions} placeholder={t('e.g. 3 times daily')} className="h-8 text-xs" onChange={e => set('usageInstructions', e.target.value)} />
      </TableCell>
      <TableCell className="whitespace-nowrap">
        <Input value={line.expiryDate} placeholder="YYYY-MM-DD" className={cn('h-8 text-xs w-28', badExpiry(line) && MISSING)} onChange={e => set('expiryDate', e.target.value)} />
      </TableCell>
      <TableCell className="whitespace-nowrap">
        <Input value={line.parentUnit} placeholder={t('Box')} className="h-8 text-xs w-20" onChange={e => set('parentUnit', e.target.value)} />
      </TableCell>
      <TableCell className="whitespace-nowrap">
        <Input value={line.childUnit} placeholder={t('Optional')} className="h-8 text-xs w-20" onChange={e => set('childUnit', e.target.value)} />
      </TableCell>
      <TableCell className="whitespace-nowrap">
        <Input
          type="number" step="1" min="1" placeholder="1"
          value={line.childUnit ? (line.convFactor || '') : ''} disabled={!line.childUnit}
          title={line.childUnit ? '' : t('Set small unit first')}
          className="h-8 text-xs w-14"
          onChange={e => set('convFactor', Math.max(1, whole(e.target.value)))}
        />
      </TableCell>
      <TableCell className="whitespace-nowrap">
        <QtyInput
          compact
          cf={line.convFactor || 1} parentUnit={line.parentUnit} childUnit={line.childUnit}
          valueBase={Math.round((line.quantity || 0) * (line.convFactor || 1))}
          onChangeBase={base => set('quantity', base / (line.convFactor || 1))}
        />
      </TableCell>
      <TableCell className="whitespace-nowrap">
        <Input
          type="number" step="0.001" min="0" placeholder="0" value={line.costPerParent || ''}
          className={cn('h-8 text-xs w-20', line.costPerParent <= 0 && MISSING)}
          onChange={e => onChange(line._key, l => changeCost(l, parseCost(e.target.value), usualMarkup))}
        />
      </TableCell>
      <TableCell className="whitespace-nowrap">
        <Input
          type="number" step="1" min="0" value={line.sellPrice || ''} placeholder={String(priceFromMarkup(line.costPerParent, usualMarkup))}
          className="h-8 text-xs w-20" onChange={e => set('sellPrice', whole(e.target.value))}
        />
      </TableCell>
      <TableCell className="whitespace-nowrap">
        <Input
          type="number" step="1" min="0" value={line.childUnit ? (line.sellPriceChild || '') : ''} disabled={!line.childUnit}
          placeholder={line.childUnit ? String(Math.floor((line.sellPrice || 0) / (line.convFactor || 1))) : '—'}
          className="h-8 text-xs w-20" onChange={e => set('sellPriceChild', whole(e.target.value))}
        />
      </TableCell>
      <TableCell>
        <div className="flex items-center gap-0.5">
          {onPark && (
            <Button
              variant="ghost" size="icon" title={parked ? t('Unpark item') : t('Park for later')}
              className={cn('h-7 w-7', parked ? 'text-amber-500 hover:text-amber-600' : 'text-muted-foreground hover:text-amber-500')}
              onClick={() => onPark(line._key)}
            >
              <Bookmark className={cn('h-3.5 w-3.5', parked && 'fill-current')} />
            </Button>
          )}
          <Button variant="ghost" size="icon" className="h-7 w-7 text-muted-foreground hover:text-destructive" onClick={() => onRemove(line._key)}>
            <Trash2 className="h-3.5 w-3.5" />
          </Button>
        </div>
      </TableCell>
    </TableRow>
  );
});

/** A category to choose, or the name of a new one. */
function CategoryField({ value, options, onChange }: { value: string; options: ComboboxOption[]; onChange: (name: string) => void }) {
  const { t } = useTranslation();
  const [typing, setTyping] = useState(false);
  const finish = (typed: string) => {
    if (typed.trim()) onChange(typed.trim());
    setTyping(false);
  };
  if (typing) {
    return (
      <Input
        autoFocus className="h-8 text-xs" placeholder={t('New category name')}
        onKeyDown={e => {
          if (e.key === 'Enter') finish(e.currentTarget.value);
          if (e.key === 'Escape') setTyping(false);
        }}
        onBlur={e => finish(e.target.value)}
      />
    );
  }
  return (
    <div className="flex items-center gap-1">
      <Combobox
        value={value} onValueChange={onChange} options={options}
        placeholder={t('Category')} searchPlaceholder={t('Search categories...')} emptyText={t('No categories found')}
        className="h-8 text-xs flex-1"
      />
      <Button variant="ghost" size="icon" className="h-7 w-7 shrink-0" onClick={() => setTyping(true)} title={t('Create new category')}>
        <Plus className="h-3 w-3" />
      </Button>
    </div>
  );
}

/** For the footer: how many lines are ready, and what they add up to. */
export function ReviewSummary({ invoice }: { invoice: InvoiceLines }) {
  const { t } = useTranslation();
  const { lines, incomplete } = invoice;
  return (
    <div className="flex items-center gap-3">
      <Badge variant="success">
        <CheckCircle2 className="me-1 h-3 w-3" />
        {lines.length - incomplete} {t('valid')}
      </Badge>
      {incomplete > 0 && (
        <Badge variant="destructive">
          <XCircle className="me-1 h-3 w-3" />
          {incomplete} {t('errors')}
        </Badge>
      )}
      <span className="text-sm text-muted-foreground">
        {t('Total')}: <span className="font-medium text-foreground">{formatCurrency(linesTotal(lines))}</span>
      </span>
    </div>
  );
}

export function NextToMatch({ invoice, onClick }: { invoice: InvoiceLines; onClick: () => void }) {
  const { t } = useTranslation();
  const { lines, incomplete } = invoice;
  return (
    <Button
      size="sm" onClick={onClick} disabled={lines.length === 0 || incomplete > 0}
      title={incomplete > 0 ? t('Fix {{n}} errors to continue', { n: incomplete }) : ''}
    >
      {t('Next')}
      <ChevronRight className="ms-1 h-4 w-4" />
    </Button>
  );
}

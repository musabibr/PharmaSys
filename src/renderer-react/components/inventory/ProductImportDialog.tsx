import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { ArrowLeft, CheckCircle2, Download, FileSpreadsheet, Loader2, XCircle } from 'lucide-react';
import { api, localMessage } from '@/api';
import { usePermission } from '@/hooks/usePermission';
import { readSheet, saveSheet } from '@/lib/spreadsheet';
import { invalidateProducts, requireProducts } from '@/stores/products.store';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { FileDropZone } from '@/components/ui/file-drop-zone';
import { Progress } from '@/components/ui/progress';
import { todayLocalISO } from '../../../core/common/dates';
import { lineTotal } from '../../../core/common/purchase-lines';
import { productFinder } from '../../../core/common/purchase-match';
import { ImportOptionsForm, type ImportOptions } from './ImportOptions';
import { ImportPreview } from './ImportPreview';
import { answerRow, groupErrors, invoiceLine, isImported, isOpen, planImport, readRows, reportOf, sendRows, type ImportReport, type ImportRow } from './import-rows';
import { TEMPLATE_EXAMPLE_ROW, TEMPLATE_HEADERS } from './productIeSchema';

interface ProductImportDialogProps {
  /** Ask first what to do with products that exist already, and which invoice the stock came with. */
  withOptions: boolean;
  onClose: () => void;
  onImported: () => void;
}

/** Products and stock from an Excel or CSV file: choose it, check its rows, import them. */
export function ProductImportDialog({ withOptions, onClose, onImported }: ProductImportDialogProps) {
  const { t } = useTranslation();
  const mayEdit = usePermission('inventory.products.manage');
  const mayPrice = usePermission('inventory.batches.manage');
  const canInvoice = usePermission('purchases.manage');
  const canUpdate = mayEdit && mayPrice;

  const [options, setOptions] = useState<ImportOptions>(() => ({
    action: withOptions && canUpdate ? 'both' : 'stock', invoice: 'none', supplierId: 'none', reference: '', date: todayLocalISO(), dateValid: true,
  }));
  const [file, setFile] = useState<{ name: string; rows: ImportRow[]; key: string } | null>(null);
  /** How many of how many rows are done, while importing. */
  const [progress, setProgress] = useState<[number, number] | null>(null);
  const [report, setReport] = useState<ImportReport | null>(null);
  const selected = file?.rows.filter(isImported) ?? [];
  const dateMissing = options.invoice === 'new' && !(options.date && options.dateValid);

  async function read(chosen: File) {
    let sheet;
    try {
      sheet = await readSheet(chosen);
    } catch {
      toast.error(t('Failed to read file. Make sure it is a valid Excel file.'));
      return;
    }
    if (!sheet?.length) {
      toast.error(t('No data rows found in file'));
      return;
    }
    try {
      const rows = readRows(sheet, await requireProducts(), options.action, t);
      if (rows) setFile({ name: chosen.name, rows, key: crypto.randomUUID() });
      else toast.error(t('No column with product names found. Use the headings of the template.'));
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  }

  function saveInvoice(rows: ImportRow[], key: string) {
    const items = rows.map(invoiceLine);
    if (options.invoice !== 'new') return api.purchases.addItems(Number(options.invoice), { items });
    return api.purchases.create({
      purchase_date: options.date,
      supplier_id: options.supplierId === 'none' ? undefined : Number(options.supplierId),
      invoice_reference: options.reference.trim() || undefined,
      total_amount: items.reduce((sum, item) => sum + lineTotal(item.quantity, item.cost_per_parent), 0),
      items,
      payment_plan: { type: 'full' },
      idempotency_key: key,
    });
  }

  async function run() {
    if (!file) return;
    const plan = planImport(selected, options.invoice !== 'none');
    const total = plan.invoiced.length + plan.items.length;
    setProgress([0, total]);
    try {
      // The invoice is saved with all of its lines or not at all, and before anything else.
      if (plan.invoiced.length > 0) await saveInvoice(plan.invoiced, file.key);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : String(err));
      setProgress(null);
      return;
    }
    const results = await sendRows(plan.items.map(({ item }) => item), api.products.bulkCreate, done => setProgress([plan.invoiced.length + done, total]));
    invalidateProducts();
    if (mayEdit) await keepApart(selected.filter(row => row.isAlike === false));
    onImported();
    setReport(reportOf(plan, results));
    setProgress(null);
  }

  /** The app doesn't ask again about new products that only look like others. */
  async function keepApart(rows: ImportRow[]) {
    if (rows.length === 0) return;
    try {
      const { exact } = productFinder(await requireProducts());
      for (const row of rows) {
        const made = exact(row);
        if (made) await api.products.markDifferent(made.id, row.alike!.product.id, true);
      }
    } catch { /* then it asks again */ }
    invalidateProducts();
  }

  const step = report ? 'done' : progress ? 'importing' : file ? 'preview' : 'choose';
  return (
    <Dialog open onOpenChange={() => { if (!progress) onClose(); }}>
      <DialogContent className="flex max-h-[90vh] flex-col sm:max-w-5xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <FileSpreadsheet className="h-5 w-5" />
            {withOptions ? t('Smart Import Products') : t('Bulk Import Products')}
          </DialogTitle>
          <DialogDescription>
            {step === 'choose' && t('Choose an Excel or CSV file, or download the template to get started.')}
            {step === 'preview' && t('Check what will happen to each row. Rows with errors are left out.')}
            {step === 'importing' && t('Importing products...')}
            {step === 'done' && t('The import is finished.')}
          </DialogDescription>
        </DialogHeader>

        {step === 'choose' && (
          <>
            <div className="min-h-0 space-y-4 overflow-y-auto p-0.5">
              {withOptions && (canUpdate || canInvoice) && (
                <ImportOptionsForm options={options} onChange={change => setOptions(prev => ({ ...prev, ...change }))} canUpdate={canUpdate} canInvoice={canInvoice} />
              )}
              <FileDropZone
                extensions={['.xlsx', '.xls', '.csv']}
                label={t('Drop Excel/CSV file here or click to browse')}
                busyLabel={t('Reading the file...')}
                wrongKind={t('Please upload an Excel or CSV file')}
                onFile={read}
                className={withOptions ? 'min-h-[130px]' : undefined}
              />
            </div>
            <DialogFooter className="sm:justify-between">
              <Button variant="outline" onClick={() => void saveSheet({ file: 'pharmasys-import-template.xlsx', sheet: 'Products', headings: TEMPLATE_HEADERS, rows: [TEMPLATE_EXAMPLE_ROW] })}>
                <Download className="me-1.5 h-4 w-4" />
                {t('Download Template')}
              </Button>
              <Button variant="outline" onClick={onClose}>{t('Cancel')}</Button>
            </DialogFooter>
          </>
        )}

        {step === 'preview' && file && (
          <>
            <ImportPreview
              fileName={file.name}
              rows={file.rows}
              canUpdate={canUpdate}
              onChange={(which, change) => setFile({ ...file, rows: file.rows.map(row => (which(row) ? { ...row, ...change } : row)) })}
              onAnswer={(which, isAlike) => setFile({ ...file, rows: file.rows.map(row => (which(row) ? answerRow(row, isAlike) : row)) })}
            />
            <DialogFooter>
              <Button variant="outline" onClick={() => setFile(null)}>
                <ArrowLeft className="me-1.5 h-4 w-4" />
                {t('Back')}
              </Button>
              <Button onClick={() => void run()} disabled={selected.length === 0 || dateMissing || selected.some(isOpen)}>
                {t('Import {{n}} rows', { n: selected.length })}
              </Button>
            </DialogFooter>
          </>
        )}

        {step === 'importing' && progress && (
          <div className="flex flex-col items-center gap-4 py-8" role="status">
            <Loader2 className="h-12 w-12 animate-spin text-primary" />
            <p className="text-sm font-medium">{t('Processing {{current}} / {{total}}...', { current: progress[0], total: progress[1] })}</p>
            <Progress className="max-w-xs" value={progress[1] ? (100 * progress[0]) / progress[1] : 0} />
          </div>
        )}

        {step === 'done' && report && (
          <>
            <Report report={report} />
            <DialogFooter>
              <Button onClick={onClose}>{t('Done')}</Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function Report({ report }: { report: ImportReport }) {
  const { t } = useTranslation();
  const errors = groupErrors(report.failed.map(({ row, message }) => ({ row, message: localMessage(message) || t('Unknown error') })));
  const outcomes = [
    [t('New products'), report.created],
    [t('Updated products'), report.updated],
    [t('Batches added'), report.batches],
    [t('Rows of existing products without stock to add'), report.unchanged],
  ] as const;

  return (
    <div className="min-h-0 space-y-3 overflow-y-auto text-sm">
      <ul className="space-y-1">
        {outcomes.filter(([, count]) => count > 0).map(([label, count]) => (
          <li key={label} className="flex items-center gap-2"><CheckCircle2 className="h-4 w-4 text-success" />{label}: {count}</li>
        ))}
        {report.failed.length > 0 && (
          <li className="flex items-center gap-2 text-destructive"><XCircle className="h-4 w-4" />{t('Rows not imported')}: {report.failed.length}</li>
        )}
      </ul>
      {errors.length > 0 && (
        <ul className="space-y-1 rounded-md border bg-destructive/5 p-3 text-xs text-destructive">
          {errors.map(({ rows, message }) => <li key={message}>{t('Row {{rows}}: {{message}}', { rows, message })}</li>)}
        </ul>
      )}
    </div>
  );
}

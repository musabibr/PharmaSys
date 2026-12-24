import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { AlertCircle, Bookmark, ChevronLeft, ChevronRight, FileText, FolderOpen, Loader2, PenLine, Save } from 'lucide-react';
import { api } from '@/api';
import { formatCurrency } from '@/lib/utils';
import { invalidateProducts } from '@/stores/products.store';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { linesTotal, type ImportItem } from './lines';
import { MatchStep } from './MatchStep';
import { PdfDropZone } from './PdfDropZone';
import { PurchaseDetailsForm } from './PurchaseDetailsForm';
import { newDetails, paymentInput, paymentProblem, type PurchaseDetails } from './purchase-details';
import { clearDraft, readDraft, writeDraft, type PurchaseStep } from './purchase-draft';
import { readPurchaseFile } from './purchase-file';
import { NextToMatch, ReviewStep, ReviewSummary } from './ReviewStep';
import { StepFooter, Stepper } from './steps';
import { useInvoiceLines, type InvoiceLines } from './useInvoiceLines';

interface CreatePurchaseFlowProps {
  onComplete: () => void;
  /** Goes to the invoice that is typed by hand. */
  onManual: () => void;
}

/** An invoice from a file: read, reviewed, matched with the shop's products, and saved. */
export function CreatePurchaseFlow({ onComplete, onManual }: CreatePurchaseFlowProps) {
  const { t } = useTranslation();
  const [step, setStep] = useState<PurchaseStep>('import');
  const invoice = useInvoiceLines();
  const [pdfFileName, setPdfFileName] = useState('');
  const [details, setDetails] = useState(() => newDetails());
  const [dateValid, setDateValid] = useState(true);
  const changeDetails = (change: Partial<PurchaseDetails>) => setDetails(prev => ({ ...prev, ...change }));

  const fromLines = linesTotal(invoice.matched);
  const total = details.totalOverride ?? fromLines;

  // ─── Kept on this device until it is saved ───

  /** A purchase kept earlier, until it is resumed or discarded. */
  const [found, setFound] = useState(() => {
    const draft = readDraft(false);
    return draft?.importItems.length ? draft : null;
  });
  const { kept } = invoice;
  const keep = () => writeDraft(false, { step, pdfFileName, ...kept, ...details });
  useEffect(() => {
    if (!found && step !== 'import') keep();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- everything `keep` stores
  }, [found, step, pdfFileName, kept, details]);

  function resume() {
    if (!found) return;
    const { step: at, pdfFileName: file, manualItems: _typed, manualMode: _mode, importItems, matchedItems, parkedKeys, editedKeys, matchMarkup, savedAt: _, ...rest } = found;
    setStep(at);
    setPdfFileName(file);
    invoice.resume({ importItems, matchedItems, parkedKeys, editedKeys, matchMarkup });
    setDetails(rest);
    setFound(null);
  }

  /** Not wanted any more, or saved. */
  const forget = () => clearDraft(false);

  function hold() {
    keep();
    onComplete();
  }

  const [leaving, setLeaving] = useState(false);

  // ─── Steps ───

  function review(next: ImportItem[], fileName: string) {
    invoice.start(next);
    setPdfFileName(fileName);
    setStep('review');
  }

  async function readFile(file: File) {
    let read: ReturnType<typeof readPurchaseFile>;
    try {
      read = readPurchaseFile(await file.text());
    } catch {
      toast.error(t('Failed to read file'));
      return;
    }
    if (!read) {
      toast.error(t('Invalid file — expected a PharmaSys purchase export'));
      return;
    }
    const { lines: fromFile, details: about, supplierName } = read;
    changeDetails(about);
    review(fromFile, '');
    toast.success(t('Imported {{count}} items from file', { count: fromFile.length }));
    if (!supplierName) return;
    const supplier = (await api.suppliers.getAll().catch(() => [])).find(s => s.name === supplierName);
    if (supplier) changeDetails({ supplierId: supplier.id });
  }

  async function toMatch() {
    setStep('match');
    if (!await invoice.match()) setStep('review');
  }

  // ─── Saving ───

  const [saving, setSaving] = useState(false);
  const [confirmMismatch, setConfirmMismatch] = useState(false);
  const [idempotencyKey] = useState(() => crypto.randomUUID());

  /** What has to be put right first. */
  function problem(): string | null {
    if (!(total > 0)) return t('Invoice total is required');
    if (!details.purchaseDate) return t('Purchase date is required');
    return paymentProblem(details, total, t);
  }

  async function save(mismatchConfirmed = false) {
    const wrong = problem();
    if (wrong) {
      toast.error(wrong);
      return;
    }
    setSaving(true);
    try {
      const { received, parked } = await invoice.toSave();
      await api.purchases.create({
        supplier_id: details.supplierId ?? undefined,
        invoice_reference: details.invoiceRef || undefined,
        purchase_date: details.purchaseDate,
        total_amount: total,
        alert_days_before: details.alertDays,
        notes: details.notes || undefined,
        items: received,
        ...paymentInput(details, total),
        pending_items: parked,
        idempotency_key: idempotencyKey,
        force_confirm_mismatch: mismatchConfirmed,
      });
      invalidateProducts();
      toast.success(t('Purchase created successfully'));
      forget();
      onComplete();
    } catch (err: unknown) {
      if ((err as { code?: string }).code === 'TOTAL_MISMATCH') setConfirmMismatch(true);
      else toast.error(err instanceof Error ? err.message : t('Failed to create purchase'));
    } finally {
      setSaving(false);
    }
  }

  // ─── Render ───

  const cancelButton = (size?: 'sm') => (
    <Button variant="destructive" size={size} onClick={() => setLeaving(true)}>{t('Cancel')}</Button>
  );
  const holdButton = (size?: 'sm') => (
    <Button variant="outline" size={size} onClick={hold} className="gap-1.5" title={t('Save and resume later')}>
      <Bookmark className={size ? 'h-3.5 w-3.5' : 'h-4 w-4'} />
      {t('Hold')}
    </Button>
  );

  return (
    <div className="flex h-full flex-col">
      <div className="shrink-0 px-4 pt-3">
        <Stepper
          className="mb-4"
          current={step}
          steps={[{ id: 'import', label: t('Import') }, { id: 'review', label: t('Review') }, { id: 'match', label: t('Match') }, { id: 'details', label: t('Purchase') }]}
        />
      </div>

      <div className="flex-1 overflow-y-auto min-h-0 space-y-4 px-4 py-3">
        {step === 'import' && <ImportStep onLines={review} onFile={file => void readFile(file)} onManual={onManual} />}

        {step === 'review' && (
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                {t('Review Imported Data')}
                {pdfFileName && (
                  <Badge variant="outline" className="font-normal">
                    <FileText className="me-1 h-3 w-3" />
                    {pdfFileName}
                  </Badge>
                )}
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4"><ReviewStep invoice={invoice} canPark /></CardContent>
          </Card>
        )}

        {step === 'match' && (
          <Card>
            <CardHeader><CardTitle>{t('Product Matching')}</CardTitle></CardHeader>
            <CardContent className="space-y-4"><MatchStep invoice={invoice} /></CardContent>
          </Card>
        )}

        {step === 'details' && (
          <PurchaseDetailsForm
            details={details}
            onChange={changeDetails}
            onDateValidity={setDateValid}
            linesTotal={fromLines}
            total={total}
            parkedCount={invoice.parkedCount}
          >
            <ImportedLines invoice={invoice} fileName={pdfFileName} total={total} />
          </PurchaseDetailsForm>
        )}
      </div>

      {step === 'review' && (
        <StepFooter>
          <div className="flex items-center gap-2">
            {cancelButton('sm')}
            {holdButton('sm')}
            <NextToMatch invoice={invoice} onClick={() => void toMatch()} />
          </div>
          <ReviewSummary invoice={invoice} />
        </StepFooter>
      )}
      {step === 'match' && !invoice.matching && (
        <StepFooter>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => setStep('review')}>
              <ChevronLeft className="me-1 h-4 w-4" />
              {t('Back')}
            </Button>
            <Button size="sm" onClick={() => setStep('details')}>
              {t('Next')}
              <ChevronRight className="ms-1 h-4 w-4" />
            </Button>
            {cancelButton('sm')}
            {holdButton('sm')}
          </div>
        </StepFooter>
      )}
      {step === 'details' && (
        <StepFooter>
          <div className="flex items-center gap-2">
            <Button variant="outline" onClick={() => setStep('match')}>
              <ChevronLeft className="me-1 h-4 w-4" />
              {t('Back')}
            </Button>
            {cancelButton()}
            {holdButton()}
          </div>
          <Button onClick={() => void save()} disabled={saving || !total || !dateValid} className="gap-1.5" size="lg">
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
            {t('Confirm Purchase')}
          </Button>
        </StepFooter>
      )}

      {/* It has to be decided first: anything entered now would be kept in its place. */}
      <Dialog open={!!found} onOpenChange={() => {}}>
        <DialogContent className="max-w-sm" onPointerDownOutside={e => e.preventDefault()}>
          <DialogHeader>
            <DialogTitle>{t('Resume unsaved draft?')}</DialogTitle>
            <DialogDescription>
              {t('You have an unsaved purchase from {{when}} with {{count}} items. Resume where you left off?', {
                when: found?.savedAt ? new Date(found.savedAt).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' }) : '',
                count: found?.importItems.length ?? 0,
              })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => { forget(); setFound(null); }}>{t('Discard')}</Button>
            <Button onClick={resume}>{t('Resume')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={confirmMismatch} onOpenChange={setConfirmMismatch}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-destructive">
              <AlertCircle className="h-5 w-5" />
              {t('Total Mismatch')}
            </DialogTitle>
            <DialogDescription className="pt-2 text-base text-foreground">
              {t('The invoice total is {{total}}, but its items add up to {{items}}. Save it like this?', { total: formatCurrency(total), items: formatCurrency(fromLines) })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="mt-4">
            <Button variant="outline" onClick={() => setConfirmMismatch(false)}>{t('Cancel')}</Button>
            <Button variant="destructive" onClick={() => { setConfirmMismatch(false); void save(true); }}>{t('Confirm Mismatch')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={leaving} onOpenChange={setLeaving}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>{t('Leave this purchase?')}</DialogTitle>
            <DialogDescription>
              {t('Hold it to finish later, or discard to lose your progress.')}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setLeaving(false)}>{t('Keep editing')}</Button>
            <Button variant="destructive" onClick={() => { forget(); onComplete(); }}>{t('Discard')}</Button>
            <Button onClick={hold} className="gap-1.5">
              <Bookmark className="h-4 w-4" />
              {t('Hold & resume later')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** From a PDF, from a file saved by this app, or by hand. */
function ImportStep({ onLines, onFile, onManual }: {
  onLines: (lines: ImportItem[], fileName: string) => void;
  onFile: (file: File) => void;
  onManual: () => void;
}) {
  const { t } = useTranslation();
  const input = useRef<HTMLInputElement>(null);
  return (
    <Card>
      <CardHeader><CardTitle>{t('Import Invoice')}</CardTitle></CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm text-muted-foreground">{t('Upload PDF invoice or skip to enter manually')}</p>
        <PdfDropZone onLines={onLines} />
        <input
          ref={input} type="file" accept=".json" className="hidden"
          onChange={e => { const file = e.target.files?.[0]; if (file) onFile(file); e.target.value = ''; }}
        />
        <div className="flex flex-col items-center gap-2 pt-2 sm:flex-row sm:justify-center">
          <Button variant="outline" size="lg" onClick={() => input.current?.click()} className="gap-2 w-full sm:w-auto">
            <FolderOpen className="h-4 w-4" />
            <div className="flex flex-col items-start">
              <span className="text-sm font-medium">{t('Import from Saved File')}</span>
              <span className="text-xs text-muted-foreground">{t('Load a previously exported PharmaSys invoice')}</span>
            </div>
          </Button>
          <Button variant="outline" size="lg" onClick={onManual} className="gap-2 w-full sm:w-auto">
            <PenLine className="h-4 w-4" />
            <div className="flex flex-col items-start">
              <span className="text-sm font-medium">{t('Enter Invoice Manually')}</span>
              <span className="text-xs text-muted-foreground">{t('Type a few letters or scan, the rest is filled in')}</span>
            </div>
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

/** What was imported and matched, in short. */
function ImportedLines({ invoice, fileName, total }: { invoice: InvoiceLines; fileName: string; total: number }) {
  const { t } = useTranslation();
  const { matched, summary } = invoice;
  return (
    <Card className="bg-muted/30">
      <CardContent className="p-4">
        <div className="flex items-center gap-3">
          <FileText className="h-5 w-5 text-muted-foreground" />
          <div>
            <p className="text-sm font-medium">{fileName}</p>
            <p className="text-xs text-muted-foreground">
              {matched.length} {t('items from PDF')} · {t('Total')}: {formatCurrency(total)}
            </p>
            <p className="text-xs text-muted-foreground">
              {summary.existing} {t('existing products')} + {summary.created} {t('new products')}
            </p>
            {summary.unitsChange > 0 && (
              <p className="text-xs text-amber-700 dark:text-amber-400">
                {t('Products whose units change: {{count}}', { count: summary.unitsChange })}
              </p>
            )}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

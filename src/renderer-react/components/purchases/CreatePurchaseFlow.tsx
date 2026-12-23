import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { AlertCircle, Bookmark, ChevronLeft, ChevronRight, FileText, FolderOpen, Loader2, PenLine, Save } from 'lucide-react';
import { api, throwIfError } from '@/api';
import { formatCurrency } from '@/lib/utils';
import { loadProducts } from '@/stores/products.store';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { linesTotal, matchLine, newLine, productDetails, toPurchaseItem, type ImportItem, type MatchedItem } from './lines';
import { ManualItems } from './ManualItems';
import { MatchStep } from './MatchStep';
import { PdfDropZone } from './PdfDropZone';
import { PurchaseDetailsForm } from './PurchaseDetailsForm';
import { newDetails, paymentInput, paymentProblem, type PurchaseDetails } from './purchase-details';
import { clearDraft, readDraft, writeDraft, type PurchaseStep } from './purchase-draft';
import { readPurchaseFile } from './purchase-file';
import { NextToMatch, ReviewStep, ReviewSummary } from './ReviewStep';
import { StepFooter, Stepper } from './steps';
import { useInvoiceLines, type InvoiceLines } from './useInvoiceLines';

/** Values are read when the screen opens; give it another `key` to start again with others. */
interface CreatePurchaseFlowProps {
  onComplete: () => void;
  /** Typed by hand, without the import steps. */
  startManual?: boolean;
  initialSupplierId?: number;
  /** Start with a line for this product, at this cost and price (e.g. those of its last purchase). */
  initialProductId?: number;
  initialCost?: number;
  initialSellPrice?: number;
  /** Receive against a sent purchase order: its supplier, and the boxes still to come as lines. */
  purchaseOrder?: { id: number; po_number: string; supplier_id: number; supplier_name?: string; items: Array<{ product_id: number; quantity: number; cost_parent: number | null }> };
}

export function CreatePurchaseFlow({
  onComplete, startManual = false, initialSupplierId, initialProductId, initialCost, initialSellPrice, purchaseOrder,
}: CreatePurchaseFlowProps) {
  const { t } = useTranslation();
  const [step, setStep] = useState<PurchaseStep>(startManual ? 'details' : 'import');
  const invoice = useInvoiceLines();
  const [pdfFileName, setPdfFileName] = useState('');
  const [manualItems, setManualItems] = useState<MatchedItem[]>([]);
  const [manualMode, setManualMode] = useState<'items' | 'total'>(purchaseOrder || initialProductId != null ? 'items' : 'total');
  const [details, setDetails] = useState(() => newDetails({ supplierId: purchaseOrder?.supplier_id ?? initialSupplierId ?? null }));
  const [dateValid, setDateValid] = useState(true);
  const changeDetails = (change: Partial<PurchaseDetails>) => setDetails(prev => ({ ...prev, ...change }));

  const imported = invoice.lines.length > 0;
  /** Typed as a total. Items typed before switching to it are kept for switching back, and nothing more. */
  const totalOnly = !imported && manualMode === 'total';
  const lines = imported ? invoice.matched : totalOnly ? [] : manualItems;
  const fromLines = imported || lines.length > 0 ? linesTotal(lines) : null;
  const total = totalOnly ? details.totalAmount : details.totalOverride ?? fromLines ?? details.totalAmount;

  // Start with the lines of the order, or with the product to buy again
  useEffect(() => {
    if (!purchaseOrder && initialProductId == null) return;
    void loadProducts().then(products => {
      const byId = new Map(products.map(p => [p.id, p]));
      const wanted: Array<{ id: number; values: Partial<ImportItem> }> = purchaseOrder
        ? purchaseOrder.items.map(i => ({ id: i.product_id, values: { quantity: i.quantity, costPerParent: Math.max(0, i.cost_parent ?? 0) } }))
        : [{ id: initialProductId!, values: { costPerParent: Math.max(0, initialCost ?? 0), sellPrice: Math.max(0, initialSellPrice ?? 0), sellPriceChild: 0 } }];
      setManualItems(wanted.flatMap(({ id, values }) => {
        const product = byId.get(id);
        return product ? [matchLine(newLine({ ...productDetails(product), ...values }), product)] : [];
      }));
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps -- once, see the props
  }, []);

  // ─── Kept on this device until it is saved ───

  /** A purchase kept earlier, until it is resumed or discarded. */
  const [found, setFound] = useState(() => (purchaseOrder ? null : readDraft(startManual)));
  const { kept } = invoice;
  const keep = () => {
    if (!purchaseOrder) writeDraft(startManual, { step, pdfFileName, ...kept, ...details, manualItems, manualMode });
  };
  useEffect(() => {
    if (!found && (startManual || step !== 'import')) keep();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- everything `keep` stores
  }, [found, step, pdfFileName, kept, details, manualItems, manualMode]);

  function resume() {
    if (!found) return;
    const { step: at, pdfFileName: file, manualItems: typed, manualMode: mode, importItems, matchedItems, parkedKeys, editedKeys, matchMarkup, savedAt: _, ...rest } = found;
    setStep(at);
    setPdfFileName(file);
    invoice.resume({ importItems, matchedItems, parkedKeys, editedKeys, matchMarkup });
    setDetails(rest);
    setManualItems(typed);
    setManualMode(mode);
    setFound(null);
  }

  /** Not wanted any more, or saved. An order receipt never kept anything, so it leaves alone what is there. */
  function forget() {
    if (!purchaseOrder) clearDraft(startManual);
  }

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

  function byHand() {
    invoice.start([]);
    setManualMode('total');
    setStep('details');
  }

  function back() {
    if (imported) {
      setStep('match');
    } else {
      setManualItems([]);
      setStep('import');
    }
  }

  // ─── Saving ───

  const [saving, setSaving] = useState(false);
  const [confirmMismatch, setConfirmMismatch] = useState(false);
  const [idempotencyKey] = useState(() => crypto.randomUUID());

  /** What has to be put right first. */
  function problem(): string | null {
    if (fromLines === null && !totalOnly) return t('Add at least one item or switch to Total Only');
    if (!(total > 0)) return t('Invoice total is required');
    if (!details.purchaseDate) return t('Purchase date is required');
    for (const [i, item] of (imported ? [] : lines).entries()) {
      if (!item.name.trim()) return t('Item {{n}} is missing a product name', { n: i + 1 });
      if (item.quantity <= 0) return t('Item {{n}} quantity must be greater than 0', { n: i + 1 });
      if (item.costPerParent <= 0) return t('Item {{n}} cost must be greater than 0', { n: i + 1 });
    }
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
      const { received, parked } = imported ? await invoice.toSave() : { received: lines.map(toPurchaseItem), parked: [] };
      throwIfError(await api.purchases.create({
        supplier_id: details.supplierId ?? undefined,
        invoice_reference: details.invoiceRef || undefined,
        purchase_date: details.purchaseDate,
        total_amount: total,
        alert_days_before: details.alertDays,
        notes: details.notes || undefined,
        items: fromLines === null ? undefined : received,
        ...paymentInput(details, total),
        pending_items: parked,
        purchase_order_id: purchaseOrder?.id,
        idempotency_key: idempotencyKey,
        force_confirm_mismatch: mismatchConfirmed,
      }));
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
  /** An order is received in one go: it isn't kept, and stays open until then. */
  const holdButton = (size?: 'sm') => !purchaseOrder && (
    <Button variant="outline" size={size} onClick={hold} className="gap-1.5" title={t('Save and resume later')}>
      <Bookmark className={size ? 'h-3.5 w-3.5' : 'h-4 w-4'} />
      {t('Hold')}
    </Button>
  );

  return (
    <div className="flex h-full flex-col">
      <div className="shrink-0 px-4 pt-3">
        {(imported || step !== 'details') && (
          <Stepper
            className="mb-4"
            current={step}
            steps={[{ id: 'import', label: t('Import') }, { id: 'review', label: t('Review') }, { id: 'match', label: t('Match') }, { id: 'details', label: t('Purchase') }]}
          />
        )}
      </div>

      <div className="flex-1 overflow-y-auto min-h-0 space-y-4 px-4 py-3">
        {step === 'import' && <ImportStep onLines={review} onFile={file => void readFile(file)} onManual={byHand} />}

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
            order={purchaseOrder}
            linesTotal={fromLines}
            total={total}
            parkedCount={invoice.parkedCount}
            hideTotal={totalOnly}
          >
            {imported ? <ImportedLines invoice={invoice} fileName={pdfFileName} total={total} /> : (
              <ManualItems
                mode={manualMode} onMode={setManualMode}
                items={manualItems} onItems={setManualItems}
                total={details.totalAmount} onTotal={totalAmount => changeDetails({ totalAmount })}
                categories={invoice.categories}
              />
            )}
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
            <Button variant="outline" onClick={back}>
              <ChevronLeft className="me-1 h-4 w-4" />
              {t('Back')}
            </Button>
            {cancelButton()}
            {holdButton()}
          </div>
          <Button onClick={() => void save()} disabled={saving || !total || !dateValid} className="gap-1.5" size="lg">
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
            {imported ? t('Confirm Purchase') : t('Create Purchase')}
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
                count: found ? found.importItems.length || found.manualItems.length : 0,
              })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2 sm:gap-0">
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
              {t('The invoice total is {{total}}, but its items add up to {{items}}. Save it like this?', { total: formatCurrency(total), items: formatCurrency(fromLines ?? 0) })}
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
              {purchaseOrder
                ? t('What you entered here will be lost. The order stays open.')
                : t('Hold it to finish later, or discard to lose your progress.')}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2 sm:gap-0">
            <Button variant="outline" onClick={() => setLeaving(false)}>{t('Keep editing')}</Button>
            <Button variant="destructive" onClick={() => { forget(); onComplete(); }}>{t('Discard')}</Button>
            {!purchaseOrder && (
              <Button onClick={hold} className="gap-1.5">
                <Bookmark className="h-4 w-4" />
                {t('Hold & resume later')}
              </Button>
            )}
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
              <span className="text-xs text-muted-foreground">{t('Skip PDF import and enter items or total directly')}</span>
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

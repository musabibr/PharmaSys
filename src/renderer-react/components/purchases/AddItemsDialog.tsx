import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { ChevronLeft, Loader2, Plus } from 'lucide-react';
import { api, throwIfError } from '@/api';
import { invalidateProducts } from '@/stores/products.store';
import { Button } from '@/components/ui/button';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { MatchStep } from './MatchStep';
import { PdfDropZone } from './PdfDropZone';
import { NextToMatch, ReviewStep, ReviewSummary } from './ReviewStep';
import { StepFooter, Stepper } from './steps';
import { useInvoiceLines } from './useInvoiceLines';

interface AddItemsDialogProps {
  purchaseId: number;
  purchaseNumber: string;
  onClose: () => void;
  onAdded: () => void;
}

/** More items for a saved purchase, through the same steps as those of a new one. */
export function AddItemsDialog({ purchaseId, purchaseNumber, onClose, onAdded }: AddItemsDialogProps) {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const invoice = useInvoiceLines();
  const [step, setStep] = useState<'import' | 'review' | 'match'>('import');
  const [saving, setSaving] = useState(false);

  /** Nothing is kept of what was entered, and a click beside the dialog closes it too. */
  async function close() {
    if (saving) return;
    const leave = invoice.lines.length === 0 || await confirm({
      title: t('Discard these items?'),
      description: t('Entered, but not added to the purchase yet: {{n}}', { n: invoice.lines.length }),
      confirmLabel: t('Discard'),
      cancelLabel: t('Keep editing'),
      destructive: true,
    });
    if (leave) onClose();
  }

  async function toMatch() {
    setStep('match');
    if (!await invoice.match()) setStep('review');
  }

  async function save() {
    setSaving(true);
    try {
      const { received } = await invoice.toSave();
      throwIfError(await api.purchases.addItems(purchaseId, { items: received }));
      invalidateProducts();
      toast.success(t('Items added successfully'));
      onAdded();
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : t('Failed to add items'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open onOpenChange={() => void close()}>
      <DialogContent className="max-w-6xl max-h-[90vh] flex flex-col p-0">
        <div className="shrink-0 px-6 pt-6">
          <DialogHeader>
            <DialogTitle>{t('Add Items to Purchase')} — {purchaseNumber}</DialogTitle>
            <DialogDescription>
              {step === 'import' && t('Import items from a PDF invoice or add them manually.')}
              {step === 'review' && t('Review and edit the imported items before matching.')}
              {step === 'match' && t('Match imported items to existing products or create new ones.')}
            </DialogDescription>
          </DialogHeader>
          <Stepper
            className="mt-4"
            current={step}
            steps={[{ id: 'import', label: t('Import') }, { id: 'review', label: t('Review') }, { id: 'match', label: t('Match') }]}
          />
        </div>

        <div className="flex-1 overflow-y-auto min-h-0 px-6 py-4 space-y-4">
          {step === 'import' && (
            <>
              <PdfDropZone onLines={lines => { invoice.start(lines); setStep('review'); }} />
              <div className="flex items-center gap-3">
                <div className="flex-1 border-t" />
                <span className="text-xs text-muted-foreground">{t('or')}</span>
                <div className="flex-1 border-t" />
              </div>
              <Button variant="outline" onClick={() => { invoice.addLine(); setStep('review'); }} className="w-full gap-1.5">
                <Plus className="h-4 w-4" />
                {t('Add Item Manually')}
              </Button>
            </>
          )}
          {step === 'review' && <ReviewStep invoice={invoice} />}
          {step === 'match' && <MatchStep invoice={invoice} />}
        </div>

        {step === 'import' && (
          <StepFooter className="justify-end px-6 shadow-none">
            <Button variant="ghost" onClick={() => void close()}>{t('Cancel')}</Button>
          </StepFooter>
        )}
        {step === 'review' && (
          <StepFooter className="px-6">
            <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" onClick={() => setStep('import')}>
                <ChevronLeft className="me-1 h-4 w-4" />
                {t('Back')}
              </Button>
              <NextToMatch invoice={invoice} onClick={() => void toMatch()} />
            </div>
            <ReviewSummary invoice={invoice} />
          </StepFooter>
        )}
        {step === 'match' && !invoice.matching && (
          <StepFooter className="px-6">
            <Button variant="outline" size="sm" onClick={() => setStep('review')}>
              <ChevronLeft className="me-1 h-4 w-4" />
              {t('Back')}
            </Button>
            <div className="flex items-center gap-2">
              <Button variant="ghost" onClick={() => void close()}>{t('Cancel')}</Button>
              <Button onClick={() => void save()} disabled={saving || invoice.matched.length === 0} className="gap-1.5">
                {saving && <Loader2 className="h-4 w-4 animate-spin" />}
                {t('Add Items')}
              </Button>
            </div>
          </StepFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}

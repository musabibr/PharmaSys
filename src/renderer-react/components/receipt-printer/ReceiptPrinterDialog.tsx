import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '@/api';
import type { Transaction } from '@/api/types';
import { getPrinters, printReceipt, type InstalledPrinter } from '@/lib/print-receipt';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import type { ReceiptPrinter } from '../../../core/common/receipt-printer';
import { PrinterChoice } from './PrinterChoice';

interface ReceiptPrinterDialogProps {
  /** Its receipt is printed as soon as the printer is chosen. */
  sale?: Transaction;
  onClose: () => void;
}

/** Asks where the receipts of this computer are printed: the first time, or when the printer has changed. */
export function ReceiptPrinterDialog({ sale, onClose }: ReceiptPrinterDialogProps) {
  const { t } = useTranslation();
  const [choice, setChoice] = useState<ReceiptPrinter | null>(null);
  const [printers, setPrinters] = useState<InstalledPrinter[]>();
  const [isFirst, setFirst] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    void (async () => {
      const [saved, found] = await Promise.all([api.receiptPrinter.getChoice(), getPrinters()]);
      setPrinters(found);
      setFirst(!saved);
      setChoice(saved ?? { printer: found[0]?.name ?? null, paper: 80, itself: false });
    })().catch((err: Error) => setError(err.message));
  }, []);

  async function save() {
    try {
      await api.receiptPrinter.save(choice!);
    } catch (err) {
      setError((err as Error).message);
      return;
    }
    onClose();
    if (sale) void printReceipt(sale);
  }

  return (
    <Dialog open onOpenChange={(isOpen) => { if (!isOpen) onClose(); }}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{t('Receipts on this computer')}</DialogTitle>
          <DialogDescription>{isFirst ? t('Where are they printed? You are asked only once.') : t('Every computer has a receipt printer of its own.')}</DialogDescription>
        </DialogHeader>
        <PrinterChoice printers={printers} value={choice} onChange={setChoice} />
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <DialogFooter>
          <Button type="button" variant="outline" className="min-h-11 hover:bg-muted hover:text-foreground" onClick={onClose}>{t('Cancel')}</Button>
          <Button type="button" className="min-h-11" disabled={!choice} onClick={() => void save()}>{sale ? t('Save and print') : t('Save')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

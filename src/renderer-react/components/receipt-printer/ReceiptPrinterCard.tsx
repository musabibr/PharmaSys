import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { useTranslation } from 'react-i18next';
import { Printer } from 'lucide-react';
import { api } from '@/api';
import { getPrinters, type InstalledPrinter } from '@/lib/print-receipt';
import type { ReceiptPrinter } from '../../../core/common/receipt-printer';
import { PrinterChoice } from './PrinterChoice';

/** The receipt printer of this computer, in Settings. Every change is kept at once. */
export function ReceiptPrinterCard() {
  const { t } = useTranslation();
  const [choice, setChoice] = useState<ReceiptPrinter | null>(null);
  const [printers, setPrinters] = useState<InstalledPrinter[]>();
  useEffect(() => {
    void api.receiptPrinter.getChoice().then(setChoice, () => { /* nothing chosen */ });
    void getPrinters().then(setPrinters);
  }, []);

  async function save(next: ReceiptPrinter) {
    const before = choice;
    setChoice(next);
    try {
      await api.receiptPrinter.save(next);
      toast.success(t('Saved'), { id: 'receipt-printer' });
    } catch (err) {
      setChoice(before);
      toast.error((err as Error).message, { id: 'receipt-printer' });
    }
  }

  return (
    <section className="space-y-4">
      <div>
        <h2 className="flex items-center gap-2 text-sm font-semibold"><Printer className="h-4 w-4 text-muted-foreground" />{t('Receipts on this computer')}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{t('Every computer has a receipt printer of its own.')}</p>
      </div>
      <div className="max-w-md"><PrinterChoice printers={printers} value={choice} onChange={(next) => void save(next)} /></div>
    </section>
  );
}

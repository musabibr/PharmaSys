import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { CircleAlert, Info, Loader2, Printer, Settings2 } from 'lucide-react';
import type { Transaction } from '@/api/types';
import { printReceipt, usePrinting } from '@/lib/print-receipt';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { ReceiptPrinterDialog } from './ReceiptPrinterDialog';

const BUTTON = 'min-h-9 hover:bg-muted hover:text-foreground';

interface PrintReceiptProps {
  sale: Transaction;
  /** Another printer can be chosen here before one fails. */
  withPrinter?: boolean;
  /** More buttons in the same row. */
  children?: ReactNode;
}

/** Prints the receipt of a sale, and says so where it didn't work. */
export function PrintReceipt({ sale, withPrinter = false, children }: PrintReceiptProps) {
  const { t } = useTranslation();
  const isBusy = usePrinting((s) => s.busy === sale.id);
  const told = usePrinting((s) => (s.told?.sale.id === sale.id ? s.told : null));
  const [choosing, setChoosing] = useState<{ sale?: Transaction } | null>(null);
  const Icon = told?.isError ? CircleAlert : Info;

  const print = async () => { if (!(await printReceipt(sale))) setChoosing({ sale }); };

  return (
    <>
      {told && !isBusy && (
        <p role={told.isError ? 'alert' : 'status'} className={cn('flex gap-1.5 text-sm leading-snug', told.isError ? 'text-destructive' : 'text-muted-foreground')}>
          <Icon className="mt-0.5 h-4 w-4 shrink-0" />{told.text}
        </p>
      )}
      <div className="flex flex-wrap gap-1.5">
        <Button type="button" variant="outline" className={cn(BUTTON, 'gap-1.5')} disabled={isBusy} onClick={() => void print()}>
          {isBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Printer className="h-4 w-4" />}
          {isBusy ? t('Printing…') : told?.isError ? t('Print again') : t('Print')}
        </Button>
        {told && !isBusy ? (
          <Button type="button" variant="outline" className={BUTTON} onClick={() => setChoosing({ sale })}>{t('Another printer')}</Button>
        ) : withPrinter && (
          <Button type="button" variant="outline" size="icon" className={cn(BUTTON, 'min-w-9')} title={t('Receipt printer')} aria-label={t('Receipt printer')} onClick={() => setChoosing({})}><Settings2 className="h-4 w-4" /></Button>
        )}
        {children}
      </div>
      {choosing && <ReceiptPrinterDialog sale={choosing.sale} onClose={() => setChoosing(null)} />}
    </>
  );
}

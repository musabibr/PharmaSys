import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import type { Transaction } from '@/api/types';
import { receiptToShow } from '@/lib/print-receipt';
import { isolated } from '@/lib/utils';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { shortNumber } from '../../../core/common/receipt-code';

/** The receipt of a sale on the screen, exactly as it is printed. */
export function ShowReceipt({ sale, onClose }: { sale: Transaction; onClose: () => void }) {
  const { t } = useTranslation();
  const frame = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    let isClosed = false;
    void receiptToShow(sale).then((page) => {
      const paper = frame.current?.contentDocument;
      if (isClosed || !paper) return;
      paper.open();
      paper.write(page);
      paper.close();
      paper.body.style.marginInline = 'auto';
      frame.current!.style.height = `${paper.documentElement.scrollHeight}px`;
    });
    return () => { isClosed = true; };
  }, [sale]);

  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent className="flex max-h-[90vh] w-auto max-w-md flex-col">
        <DialogHeader><DialogTitle>{t('Receipt {{number}}', { number: isolated(shortNumber(sale.transaction_number)) })}</DialogTitle></DialogHeader>
        <div className="min-h-0 overflow-y-auto rounded-md border bg-white">
          {/* Without the focus: Escape closes the dialog, and a frame would keep it for itself. */}
          <iframe ref={frame} tabIndex={-1} title={t('Receipt')} className="block h-96 w-[340px] max-w-full bg-white" />
        </div>
      </DialogContent>
    </Dialog>
  );
}

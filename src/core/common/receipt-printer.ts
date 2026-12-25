/** How wide the paper of a receipt printer is, in millimetres. */
export type PaperWidth = 80 | 58;

/** How a computer prints its receipts. It keeps this itself, because the printer belongs to it. */
export interface ReceiptPrinter {
  /** As Windows calls it. Null: the print window asks for one every time. */
  printer: string | null;
  paper: PaperWidth;
  /** Every receipt is printed after its sale without being asked for. */
  itself: boolean;
}

/** What was saved, or null if nobody has chosen yet. */
export function receiptPrinterFrom(saved: unknown): ReceiptPrinter | null {
  if (!saved || typeof saved !== 'object') return null;
  const { printer, paper, itself } = saved as Partial<ReceiptPrinter>;
  const name = typeof printer === 'string' && printer ? printer : null;
  return { printer: name, paper: paper === 58 ? 58 : 80, itself: name !== null && itself === true };
}

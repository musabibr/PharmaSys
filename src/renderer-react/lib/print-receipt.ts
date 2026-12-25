import { create } from 'zustand';
import { api } from '@/api';
import type { Transaction } from '@/api/types';
import i18n from '@/i18n';
import { printPage } from '@/lib/print';
import { receiptHtml, receiptShop, testPageHtml } from '@/lib/receipt';
import { useSettingsStore } from '@/stores/settings.store';
import type { PaperWidth, ReceiptPrinter } from '../../core/common/receipt-printer';

interface Printing {
  /** The sale whose receipt is on its way to the printer. */
  busy: number | null;
  /** What whoever waits for a receipt has to know. An error stays until this receipt was printed, or another one failed. */
  told: { sale: Transaction; text: string; isError: boolean } | null;
}

export const usePrinting = create<Printing>(() => ({ busy: null, told: null }));

const shop = () => receiptShop(useSettingsStore.getState().settings);
const onPaper = (paper: PaperWidth) => ({ isRtl: document.documentElement.dir === 'rtl', paper });
const receiptOf = (sale: Transaction, paper: PaperWidth) => receiptHtml(sale, shop(), i18n.t, onPaper(paper));

/** What was chosen on this computer. In a browser there is nothing to choose, and the answer has no printer in it. */
const getChoice = (): Promise<Partial<ReceiptPrinter> | null | undefined> => api.receiptPrinter.getChoice().catch(() => undefined);

export interface InstalledPrinter { name: string; label: string }

export async function getPrinters(): Promise<InstalledPrinter[]> {
  const printers = await api.receiptPrinter.getPrinters().catch(() => []);
  return Array.isArray(printers) ? printers : [];
}

const without = (sale: Transaction, busy: number | null) => (busy === sale.id ? null : busy);

/** The receipt that went to the printer last. Whoever asks for the same one again has probably got nothing. */
let sent: number | null = null;

async function send(sale: Transaction, printer: string, paper: PaperWidth, byHand: boolean): Promise<void> {
  usePrinting.setState({ busy: sale.id });
  let told: Printing['told'] = null;
  try {
    await api.receiptPrinter.print(receiptOf(sale, paper).source, printer, paper, byHand);
    if (byHand && sent === sale.id) told = { sale, text: i18n.t('Nothing comes out? Look whether the printer is switched on, its cable is plugged in, and there is paper in it.'), isError: false };
    sent = sale.id;
  } catch (err) {
    told = { sale, text: (err as Error).message, isError: true };
  }
  usePrinting.setState(({ busy, told: before }) => ({
    busy: without(sale, busy),
    told: told ?? (before?.isError && before.sale.id !== sale.id ? before : null),
  }));
}

/** The page of a receipt as it would come out of the printer of this computer, to look at it. */
export async function receiptToShow(sale: Transaction): Promise<string> {
  return receiptOf(sale, (await getChoice())?.paper ?? 80).source;
}

/** Prints the receipt of a sale. Answers false if a printer has to be chosen first. */
export async function printReceipt(sale: Transaction): Promise<boolean> {
  usePrinting.setState({ busy: sale.id });
  const choice = await getChoice();
  const paper = choice?.paper ?? 80;
  if (choice?.printer) {
    await send(sale, choice.printer, paper, true);
    return true;
  }
  const mustChoose = choice === null && (await getPrinters()).length > 0;
  usePrinting.setState(({ busy }) => ({ busy: without(sale, busy) }));
  if (!mustChoose) printPage(receiptOf(sale, paper));
  return !mustChoose;
}

/** Prints the receipt of a sale that was just finished, where this is wanted. The till doesn't wait for it. */
export async function printAfterSale(sale: Transaction): Promise<void> {
  const choice = await getChoice();
  if (choice?.printer && choice.itself) await send(sale, choice.printer, choice.paper ?? 80, false);
}

/** Fails with what is wrong with the printer. */
export const printTestPage = (printer: string, paper: PaperWidth): Promise<void> =>
  api.receiptPrinter.print(testPageHtml(printer, shop(), i18n.t, onPaper(paper)).source, printer, paper, true);

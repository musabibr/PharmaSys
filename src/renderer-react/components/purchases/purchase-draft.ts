/** A purchase that isn't saved yet, kept on this device so it can be resumed after leaving the screen or closing the app. */
import { readTypedLines, type ImportItem, type MatchedItem } from './lines';
import { newDetails, type PurchaseDetails } from './purchase-details';

export type PurchaseStep = 'import' | 'review' | 'match' | 'details';

/** The lines of an invoice as far as they got: read, reviewed and matched. */
export interface KeptLines {
  importItems: ImportItem[];
  matchedItems: MatchedItem[];
  parkedKeys: string[];
  editedKeys: string[];
  matchMarkup: number;
}

export interface PurchaseDraft extends PurchaseDetails, KeptLines {
  step: PurchaseStep;
  pdfFileName: string;
  /** Typed by hand, in the form that earlier versions had. */
  manualItems: MatchedItem[];
  manualMode: 'items' | 'total';
  savedAt: string;
}

const KEY = 'pharmasys_purchase_draft';
const KEY_MANUAL = 'pharmasys_purchase_draft_manual';

/** The kept purchase, or null when there is none, it can't be read, or nothing was entered in it. */
export function readDraft(manual: boolean): PurchaseDraft | null {
  try {
    const stored = JSON.parse(localStorage.getItem(manual ? KEY_MANUAL : KEY) ?? 'null') as Partial<PurchaseDraft> | null;
    if (!stored) return null;
    const { importItems = [], matchedItems = [], manualItems = [], parkedKeys = [], editedKeys = [], ...d } = stored;
    const entered = importItems.length + matchedItems.length + manualItems.length > 0
      || [d.supplierId, d.invoiceRef, d.totalAmount, d.notes, d.initialPayment].some(Boolean);
    if (!entered) return null;
    return {
      ...newDetails(), step: manual ? 'details' : 'import', pdfFileName: '', manualMode: 'total', matchMarkup: NaN, savedAt: '', ...d,
      importItems, matchedItems, manualItems: readTypedLines(manualItems), parkedKeys, editedKeys,
    };
  } catch {
    return null;
  }
}

export function writeDraft(manual: boolean, draft: Omit<PurchaseDraft, 'savedAt' | 'manualItems' | 'manualMode'> & Partial<PurchaseDraft>): void {
  try {
    localStorage.setItem(manual ? KEY_MANUAL : KEY, JSON.stringify({ ...draft, savedAt: new Date().toISOString() }));
  } catch { /* nothing can be stored here */ }
}

export function clearDraft(manual: boolean): void {
  try {
    localStorage.removeItem(manual ? KEY_MANUAL : KEY);
  } catch { /* nothing is stored here */ }
}

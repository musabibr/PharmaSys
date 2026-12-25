import type { Transaction } from '@/api/types';
import i18n from '@/i18n';
import { printPage } from '@/lib/print';
import { receiptHtml, receiptShop } from '@/lib/receipt';
import { useSettingsStore } from '@/stores/settings.store';

/** Prints the receipt of a sale. */
export function printReceipt(transaction: Transaction): void {
  printPage(receiptHtml(transaction, receiptShop(useSettingsStore.getState().settings), i18n.t, document.documentElement.dir === 'rtl'));
}

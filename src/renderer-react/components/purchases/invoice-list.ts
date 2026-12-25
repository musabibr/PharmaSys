/** What the list of invoices shows, and how it is asked for. */
import type { DateRange } from '@/components/ui/date-field-logic';
import type { PurchaseFilters } from '../../../core/types/models';

export type Show = 'all' | 'open' | 'partial' | 'late' | 'paid';

export interface InvoiceFilters {
  search: string;
  show: Show;
  supplierId: number | null;
  days: DateRange;
}

export const ALL_INVOICES: InvoiceFilters = { search: '', show: 'all', supplierId: null, days: { start: '', end: '' } };

const ASKED: Record<Show, PurchaseFilters> = {
  all: {},
  open: { payment_status_exclude: 'paid', by_due: true },
  partial: { payment_status: 'partial', by_due: true },
  late: { late: true, by_due: true },
  paid: { payment_status: 'paid' },
};

export function askedFor({ search, show, supplierId, days }: InvoiceFilters): PurchaseFilters {
  return {
    ...ASKED[show],
    ...(search.trim() && { search: search.trim() }),
    ...(supplierId !== null && { supplier_id: supplierId }),
    ...(days.start && { start_date: days.start }),
    ...(days.end && { end_date: days.end }),
  };
}

/** Notes for reading. The server writes down there, in short, how far the total of an invoice is from its lines. */
export const notesText = (notes: string, t: (text: string, values: { amount: string }) => string): string => notes.replace(
  /\[Delta: ([+-])([\d,.]+)(?: SDG)?\]/g,
  (_, sign: string, amount: string) => (sign === '+'
    ? t('The total is {{amount}} more than the lines together.', { amount })
    : t('The total is {{amount}} less than the lines together.', { amount })),
);

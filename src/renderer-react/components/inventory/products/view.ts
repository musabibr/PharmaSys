/** What somebody chose in the product list. It is still there after a look at a product or another page. */
import type { StockFilter } from '@/api/types';

export interface View {
  show: StockFilter | null;
  search: string;
  category: number | null;
  newestFirst: boolean;
  page: number;
}

const FILTERS: Record<StockFilter, true> = { 'sold-out': true, soon: true, slow: true, 'no-price': true };
const isFilter = (text: string | undefined): text is StockFilter => !!text && text in FILTERS;

let kept: { user: number; visit: string; view: View } | null = null;

export const keepView = (user: number, visit: string, view: View): void => { kept = { user, visit, view }; };

/** `visit` is the key of the page in the history: whoever comes back to it finds it as it was; a new visit that asks for a filter starts with that. */
export function startView(user: number, visit: string, asked?: string): View {
  const before = kept?.user === user ? kept : null;
  if (isFilter(asked) && before?.visit !== visit) return { show: asked, search: '', category: null, newestFirst: false, page: 1 };
  return before?.view ?? { show: null, search: '', category: null, newestFirst: false, page: 1 };
}

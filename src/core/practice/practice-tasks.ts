/** What to try in practice mode: small tasks from the day of a pharmacy. Used by the screens, too. */
import type { PermissionKey } from '../common/permissions';

export type PracticeTaskId =
  | 'two-boxes' | 'one-strip' | 'take-out' | 'set-aside' | 'transfer' | 'discount' | 'goods-back' | 'order-list' | 'invoice' | 'close-shift';

export interface PracticeTask {
  id: PracticeTaskId;
  /** A sentence that says everything one has to know, also the medicine. */
  text: string;
  /** Only for people who may do it: any of these. */
  needs: PermissionKey[];
}

export const PRACTICE_TASKS: PracticeTask[] = [
  { id: 'two-boxes', text: 'Sell two boxes of Panadol 500mg. The customer gives you 50,000.', needs: ['pos.sales'] },
  { id: 'one-strip', text: 'Sell one strip of Brufen, not the whole box.', needs: ['pos.sales'] },
  { id: 'take-out', text: 'Put a wrong medicine in the cart, and take it out again.', needs: ['pos.sales'] },
  { id: 'set-aside', text: 'The customer forgot his money: hold his sale, and serve the next one.', needs: ['pos.sales', 'pos.held_sales'] },
  { id: 'transfer', text: 'Sell Augmentin 1g. The customer pays by bank transfer, number 12345678.', needs: ['pos.bank_transfer'] },
  { id: 'discount', text: 'Sell a box of Nexium with a discount of 5%.', needs: ['pos.discounts'] },
  { id: 'goods-back', text: 'A customer brings something back: look for his sale, and give him his money.', needs: ['finance.transactions.return_own', 'finance.transactions.return'] },
  { id: 'order-list', text: 'Vitamin D3 is sold out: write it on the order list.', needs: ['pos.sales', 'inventory.reorder', 'purchases.manage'] },
  { id: 'invoice', text: 'New goods have come: type in the invoice of a supplier.', needs: ['purchases.manage'] },
  { id: 'close-shift', text: 'The day is over: count the money in the drawer, and close your shift.', needs: ['pos.sales'] },
];

/** What a sale was good practice for. */
export function tasksOfSale(sale: {
  payment_method: string | null; discount_amount: number;
  items?: Array<{ unit_type: string; quantity_base: number; conversion_factor_snapshot?: number; discount_percent: number }>;
}): PracticeTaskId[] {
  const items = sale.items ?? [];
  const boxes = (item: (typeof items)[number]) => (item.unit_type === 'parent' ? item.quantity_base / (item.conversion_factor_snapshot || 1) : 0);
  return [
    ...(items.some((item) => boxes(item) >= 2) ? ['two-boxes' as const] : []),
    ...(items.some((item) => item.unit_type === 'child') ? ['one-strip' as const] : []),
    ...(sale.payment_method === 'bank_transfer' || sale.payment_method === 'mixed' ? ['transfer' as const] : []),
    ...(sale.discount_amount > 0 || items.some((item) => item.discount_percent > 0) ? ['discount' as const] : []),
  ];
}

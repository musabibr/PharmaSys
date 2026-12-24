import { ConflictError } from '../types/errors';

/**
 * Two people can have the same record open on two computers. A form sends only
 * the fields that were changed in it, with their values from when it was
 * opened. So it leaves alone what somebody else changed meanwhile, and is
 * refused only if that was the same field.
 */

/** The values the changed fields had when the form was opened. */
export interface Edited {
  before?: Record<string, unknown>;
}

/** How fields are called in the message; server-ar.json has the Arabic. */
const NAMES: Record<string, string> = {
  name: 'Name', full_name: 'Full name', role: 'Role', permissions: 'Permissions', is_active: 'Active',
  generic_name: 'Generic name', category_id: 'Category', barcode: 'Barcode', usage_instructions: 'Usage instructions',
  parent_unit: 'Unit', child_unit: 'Small unit', conversion_factor: 'Units per pack', min_stock_level: 'Min stock level',
  requires_expiry: 'Expiry date', batch_number: 'Batch number', expiry_date: 'Expiry date', quantity_base: 'Quantity', status: 'Status',
  cost_per_parent: 'Cost', cost_per_child: 'Cost', cost_per_child_override: 'Cost',
  selling_price_parent: 'Selling price', selling_price_child: 'Selling price',
  selling_price_parent_override: 'Selling price', selling_price_child_override: 'Selling price',
  phone: 'Phone', address: 'Address', notes: 'Notes', supplier_id: 'Supplier', invoice_reference: 'Invoice number',
  purchase_date: 'Purchase date', alert_days_before: 'Reminder', total_amount: 'Total amount',
  amount: 'Amount', description: 'Description', payment_method: 'Payment method', expense_date: 'Expense date',
};

/** Empty is empty, yes is 1, and the order of a list doesn't matter. */
function plain(value: unknown): unknown {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'boolean') return Number(value);
  return Array.isArray(value) ? JSON.stringify([...value].sort()) : value;
}

/** What was changed in a form, ready to be sent, or null if nothing was. */
export function changesOf<T extends object>(record: object, form: T): (Partial<T> & Edited) | null {
  const was = record as Record<string, unknown>;
  const changed = Object.entries(form).filter(([field, value]) => value !== undefined && plain(value) !== plain(was[field]));
  if (changed.length === 0) return null;
  return {
    ...Object.fromEntries(changed) as Partial<T>,
    // A value that wasn't shown (costs, to some users) can't be compared.
    before: Object.fromEntries(changed.filter(([field]) => was[field] !== undefined).map(([field]) => [field, was[field]])),
  };
}

/** Refuses an edit of a field that somebody else has changed since the form was opened. */
export function checkUnchanged(now: object, before: Edited['before'], change: object): void {
  const current = now as Record<string, unknown>;
  const wanted = change as Record<string, unknown>;
  for (const [field, was] of Object.entries(before ?? {})) {
    if (!(field in NAMES) || plain(current[field]) === plain(was) || plain(current[field]) === plain(wanted[field])) continue;
    throw new ConflictError(
      `Not saved: "${NAMES[field]}" was changed by someone else in the meantime. Close this form and open it again to see the new value.`,
    );
  }
}

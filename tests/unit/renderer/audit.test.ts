/** How entries of the audit log are shown. */
import { ACTION_FILTERS, actionLabel, diffFields, listsProducts, onlyProduct, resolveEntryName, summarizeFieldNames, tableLabel } from '@/lib/audit';
import type { AuditEntry } from '@/api/types';

const t = (text: string) => text;
const entry = (values: { old?: object; new?: object } & Partial<AuditEntry>): AuditEntry => ({
  id: 1, user_id: 1, action: 'UPDATE_BATCH', table_name: 'batches', record_id: 412, created_at: '2026-12-24 10:00:00',
  old_values: values.old ? JSON.stringify(values.old) : null, new_values: values.new ? JSON.stringify(values.new) : null, ...values,
} as AuditEntry);
const shown = (e: AuditEntry, products?: Map<number, string>) => diffFields(e, t, products).map((f) => [f.label, f.oldValue, f.newValue]);

describe('the filter by action', () => {
  it('offers every name once and finds the entries of earlier versions too', () => {
    const labels = ACTION_FILTERS.map((f) => f.label);
    expect(new Set(labels).size).toBe(labels.length);
    expect(ACTION_FILTERS.find((f) => f.label === 'Shift Opened')!.codes).toEqual(['OPEN_SHIFT', 'SHIFT_OPENED']);
    expect(ACTION_FILTERS.find((f) => f.label === 'Password Changed')!.codes).toEqual(['PASSWORD_CHANGED', 'CHANGE_PASSWORD']);
  });
});

describe('names', () => {
  it('has words for a code it does not know', () => {
    expect([actionLabel('SOME_NEW_THING'), tableLabel('some_table')]).toEqual(['Some New Thing', 'Some Table']);
  });

  it('tells what an entry is about', () => {
    expect(resolveEntryName(entry({ product_name: 'Panadol' }))).toBe('Panadol');
    expect(resolveEntryName(entry({ old: { product_name: 'Deleted Drug', expiry_date: '2027-06-30' } }))).toBe('Deleted Drug');
    expect(resolveEntryName(entry({ new: { transaction_number: 'TXN-7', total_amount: 900 } }))).toBe('TXN-7');
    expect(resolveEntryName(entry({ new: { username: 'sara' } }))).toBe('sara');
    expect(resolveEntryName(entry({ new: { variance: 0 } }))).toBeNull();
    expect(resolveEntryName(entry({ new_values: 'not json' }))).toBeNull();
  });
});

describe('the fields', () => {
  it('are named and written as in the rest of the app', () => {
    expect(shown(entry({
      old: { selling_price_parent: 1500, expiry_date: '2027-06-30', status: 'active', price_manually_set_at: null },
      new: { selling_price_parent: 1700, expiry_date: '2099-12-31', status: 'sold_out', price_manually_set_at: '2026-12-24 10:00:00', version: 4 },
    }))).toEqual([
      ['Selling Price (Base Unit)', '1500', '1700'],
      ['Expiry Date', '06/27', 'No expiry'],
      ['Status', 'Active', 'Sold out'],
      ['Price Set by Hand On', '—', '2026-12-24 10:00:00'],
    ]);
  });

  it('show what was deleted', () => {
    expect(shown(entry({ old: { purchase_number: 'PUR-3', total_amount: 9000, supplier_name: null } }))).toEqual([
      ['Purchase Number', 'PUR-3', '—'], ['Total Amount', '9000', '—'], ['Supplier name', '—', '—'],
    ]);
  });

  it('show yes and no for flags, however they were recorded', () => {
    expect(shown(entry({ old: { is_active: 1 }, new: { is_active: 0, closedShiftOverride: true, count: 1 } })))
      .toEqual([['Active', 'Yes', 'No'], ['Although the Shift Was Closed', '—', 'Yes'], ['Imported', '—', '1']]);
  });

  it('name permissions', () => {
    expect(shown(entry({ old: { permissions_json: null }, new: { permissions_json: '["pos.sales","inventory.view_costs"]' } }))[0][2])
      .toBe('Create Sales, View Cost Prices');
  });

  it('show lists line by line, with the names of the products', () => {
    const bulk = entry({
      old: { products: [{ product_id: 7, selling_price_parent: 1500 }, { product_id: 8, selling_price_parent: 90 }] },
      new: { products: [{ product_id: 7, selling_price_parent: 1700 }, { product_id: 8, selling_price_parent: 100 }], product_ids: [7, 8], options: { mode: 'increase_current', percent: 10 } },
    });
    expect(listsProducts(bulk)).toBe(true);
    expect(shown(bulk, new Map([[7, 'Panadol']]))).toEqual([
      ['Products', 'Panadol · Selling Price (Base Unit): 1500\nProduct No.: 8 · Selling Price (Base Unit): 90', 'Panadol · Selling Price (Base Unit): 1700\nProduct No.: 8 · Selling Price (Base Unit): 100'],
      ['Product Numbers', '—', 'Panadol, 8'],
      ['Options', '—', 'Mode: Raise current prices · Percent: 10'],
    ]);
  });

  it('of a change to many products can be narrowed to one', () => {
    const list = [{ product_id: 7, selling_price_parent: 1700 }, { product_id: 8, selling_price_parent: 100 }];
    const bulk = { record_id: null as unknown as number, old: { products: [{ product_id: 7, selling_price_parent: 1500 }] } };
    const expected = [['Selling Price (Base Unit)', '1500', '1700']];
    expect(shown(onlyProduct(entry({ ...bulk, new: { scope: 'bulk', products: list } }), 7))).toEqual(expected);
    expect(shown(onlyProduct(entry({ ...bulk, new: { scope: 'bulk', items: list } }), 7))).toEqual(expected);
    const own = entry({ new: { name: 'Panadol' } });
    expect(onlyProduct(own, 7)).toBe(own);
  });

  it('are summed up for a table cell, each name once', () => {
    expect(summarizeFieldNames(entry({ new: { reason: 'broken', delete_reason: 'broken', type: 'damage' } }), t)).toBe('Reason, Type');
    expect(summarizeFieldNames(entry({ new: { name: 'a', barcode: 'b', phone: 'c', notes: 'd', value: 'e' } }), t)).toBe('Name, Barcode, Phone +2');
    expect(summarizeFieldNames(entry({}), t)).toBe('');
  });
});

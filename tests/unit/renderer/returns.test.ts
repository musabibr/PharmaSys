import type { ReturnItem } from '@/api/types';
import i18n from '@/i18n';
import { findSuppliers, invoiceText, productsIn, returnMessage, toTakeOut, worthOf } from '@/components/inventory/batches/returns';

const plain = (text: string) => text.replace(/[\u2068\u2069]/g, '');
const item = (more: Partial<ReturnItem> = {}): ReturnItem => ({
  batch_id: 1, batch_number: 'B1', product_id: 7, product_name: 'Amoxil 500mg', parent_unit: 'Box', child_unit: 'Strip', conversion_factor: 10,
  expiry_date: '2027-02-28', quantity_base: 164, purchase_id: 3, purchase_number: 'PUR-0003', invoice_reference: '4711', purchase_date: '2026-10-24', ...more,
});
const items = [item(), item({ batch_id: 2, product_id: 8, product_name: 'Panadol', quantity_base: 30, purchase_id: 4, purchase_number: 'PUR-0004', invoice_reference: null })];
const message = (language: string) => plain(returnMessage('Al Noor Store', items, 'My Pharmacy', i18n.getFixedT(language) as never, language));

it('asks the supplier in English', () => {
  expect(message('en')).toBe([
    'Hello Al Noor Store,', 'these goods from you expire soon. Can you take them back or exchange them?', '',
    '1. Amoxil 500mg: 16 Box + 4 Strip, expires 02/2027, your invoice 4711 of 24/10/2026',
    '2. Panadol: 3 Box, expires 02/2027, bought on 24/10/2026', '', 'Thank you', 'My Pharmacy',
  ].join('\n'));
});

it('asks him in Arabic while the program is in English, with the units in Arabic, too', () => {
  const text = message('ar');
  expect(text).toContain('1. Amoxil 500mg: 16 صندوق + 4 شريط، ');
  expect(text).not.toMatch(/Box|Strip|expires|invoice|Hello/);
});

it('takes a batch out once, also if it came on two invoices', () => {
  expect(toTakeOut([item(), item({ purchase_id: 9, quantity_base: 20 }), item({ batch_id: 2, quantity_base: 5 })])).toEqual([{ batch_id: 1, quantity_base: 184 }, { batch_id: 2, quantity_base: 5 }]);
  expect(productsIn([item(), item({ purchase_id: 9 })])).toBe(1);
  expect(worthOf([item({ cost: 100 }), item({ cost: 50 }), item()])).toBe(150);
});

it('says on which invoice something came, with our number where he gave none', () => {
  expect(plain(invoiceText(items[0]))).toBe('4711 · 24/10/2026');
  expect(plain(invoiceText(items[1]))).toBe('PUR-0004 · 24/10/2026');
  expect(invoiceText(item({ purchase_number: null, purchase_date: null, invoice_reference: null }))).toBe('');
});

it('finds a supplier by his name or his goods', () => {
  const list = [{ supplier_id: 1, supplier_name: 'Al Noor Store', items: [items[0]] }, { supplier_id: null, supplier_name: null, items: [items[1]] }];
  expect(findSuppliers(list, 'noor')).toEqual([list[0]]);
  expect(findSuppliers(list, 'pana')).toEqual([list[1]]);
  expect(findSuppliers(list, '')).toEqual(list);
});

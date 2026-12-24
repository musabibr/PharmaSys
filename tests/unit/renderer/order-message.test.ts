import i18n from '@/i18n';
import { orderMessage } from '@/components/purchases/order-message';
import type { PurchaseOrderDetail } from '@/api/types';

const order = {
  po_number: 'PO-7', supplier_name: 'Amipharma', order_date: '2026-12-24', expected_date: '2026-12-30', notes: null,
  items: [{ product_name: ' Amoxil ', quantity: 12, parent_unit: 'Box' }, { product_name: 'شراب', quantity: 3, parent_unit: 'Bottle' }],
} as unknown as PurchaseOrderDetail;
const t = (text: string) => i18n.t(text);

afterAll(() => i18n.changeLanguage('en'));

it('says what is ordered, and until when', () => {
  expect(orderMessage(order, t).split('\n')).toEqual([
    'Purchase order PO-7', 'Supplier: Amipharma', 'Date: 24/12/2026', 'Expected delivery: 30/12/2026', '',
    '1. Amoxil — 12 Box', '2. شراب — 3 Bottle',
  ]);
  expect(orderMessage({ ...order, expected_date: null, notes: 'Morning, please' }, t).split('\n').slice(2)).toEqual([
    'Date: 24/12/2026', '', '1. Amoxil — 12 Box', '2. شراب — 3 Bottle', '', 'Morning, please',
  ]);
});

it('is in the language of the screens, units included', async () => {
  await i18n.changeLanguage('ar');
  const text = orderMessage(order, t);
  expect(text).toContain('طلب شراء PO-7');
  expect(text).toContain('Amoxil — 12 صندوق');
  expect(text).toContain('شراب — 3 زجاجة');
});

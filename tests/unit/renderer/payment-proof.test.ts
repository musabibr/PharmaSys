import { paymentProof } from '@/components/purchases/payment-proof';
import type { SupplierPayment } from '@/api/types';

jest.mock('@/stores/settings.store', () => ({}));

const shop = { name: 'Al Shifa', address: 'Khartoum', phone: '0912' } as Parameters<typeof paymentProof>[1];
const payment = {
  paid_at: '2026-12-24 14:57:03', amount: 60000, supplier_name: 'Noor <b>Store</b>', payment_method: 'cash', bank_name: null, reference_number: null, username: 'sara',
  invoices: [{ id: 1, number: 'PUR-1', reference: 'INV-7', amount: 45000 }, { id: 2, number: 'PUR-2', reference: null, amount: 15000 }],
} as unknown as SupplierPayment;
const proof = (changes: Partial<SupplierPayment> = {}) => paymentProof({ ...payment, ...changes }, shop, (text) => text).source;

it('says who got how much for which invoices, and when', () => {
  const text = proof().replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  for (const part of ['24/12/2026 14:57', '60,000 SDG', 'Cash', '1 INV-7 45,000', '2 PUR-2 15,000', 'Paid by: sara']) expect(text).toContain(part);
});

it('names the bank and the transfer', () => {
  expect(proof({ payment_method: 'bank_transfer', bank_name: 'Bankak', reference_number: '77001' })).toContain('Bank · Bankak · 77001');
});

it('prints a name as it was typed, never as part of the page', () => {
  expect(proof()).toContain('Noor &lt;b&gt;Store&lt;/b&gt;');
});

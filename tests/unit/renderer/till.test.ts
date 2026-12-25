/** What a scan, a click and a payment do at the till. */
const saved = new Map<string, string>();
(globalThis as any).localStorage = { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => { saved.set(k, v); }, removeItem: (k: string) => { saved.delete(k); } };

import type { Batch, Product } from '@/api/types';
import { likelyAmounts, NOTHING_PAID, settle, type Payment } from '@/components/pos/pay';
import { ScanReader } from '@/components/pos/scanner';
import { costOf, oneOf, stockOf, unitFor } from '@/components/pos/selling';
import { takenBase, useCartStore, type CartItem } from '@/stores/cart.store';
import { cartLine } from '../../helpers/till';

const cart = () => useCartStore.getState();
beforeEach(() => { saved.clear(); cart().clear(); });

const product = (over: Partial<Product> = {}) => ({ id: 7, name: 'Brufen', parent_unit: 'Box', child_unit: 'Strip', conversion_factor: 10, ...over }) as Product;
const batch = (over: Partial<Batch> = {}) => ({
  id: 1, batch_number: null, quantity_base: 25, expiry_date: '2030-01-31', cost_per_parent: 1500, cost_per_child: 150,
  selling_price_parent: 2000, selling_price_child: 200, ...over,
}) as Batch;
/** A line with both of its prices, as the till makes it. */
const brufen = (over: Partial<CartItem> = {}): CartItem => ({ ...oneOf(product(), [batch()], 'parent'), ...over });

describe('one more of a product', () => {
  it('comes from the batch that expires first, with the prices of both units', () => {
    expect(oneOf(product(), [batch(), batch({ id: 2, quantity_base: 5 })], 'child')).toMatchObject({
      batch_id: 1, quantity: 1, unit_type: 'child', unit_price: 200, cost_price: 150, stock_base: 30,
      prices: { parent: 2000, child: 200 }, costs: { parent: 1500, child: 150 },
    });
  });

  it('says which date to take, only where there are several', () => {
    expect(oneOf(product(), [batch(), batch({ id: 2 })], 'parent').expiry).toBeUndefined();
    expect(oneOf(product(), [batch(), batch({ id: 2, expiry_date: '2031-05-31' })], 'parent').expiry).toBe('2030-01-31');
  });

  it('has no other unit when it is sold in one only', () => {
    const only = product({ conversion_factor: 1 });
    expect(oneOf(only, [batch()], 'parent').prices).toBeUndefined();
    expect(unitFor(only, [], 25)).toBe('parent');
  });

  it('is in the unit that is in the cart, or the one it is mostly sold in', () => {
    expect(unitFor(product(), [], 25)).toBe('parent');
    expect(unitFor(product({ usual_unit: 'child' }), [], 25)).toBe('child');
    expect(unitFor(product({ usual_unit: 'child' }), [brufen()], 25)).toBe('parent');
    expect(unitFor(product(), [brufen(), brufen({ unit_type: 'child' })], 25)).toBe('child');
  });

  it('is a strip where no whole box is left', () => {
    expect(unitFor(product(), [], 9)).toBe('child');
    expect(unitFor(product(), [brufen({ quantity: 2 })], 25)).toBe('child');
  });
});

describe('the cart', () => {
  it('counts boxes and strips of a product together', () => {
    cart().addItem(brufen());
    cart().addItem(brufen());
    expect(cart().addItem(brufen())).toMatchObject({ quantity: 2, clamped: true }); // 25 strips are 2 boxes
    const strip = brufen({ unit_type: 'child', unit_price: 200 });
    expect(cart().addItem({ ...strip, quantity: 9 })).toMatchObject({ quantity: 5, clamped: true });
    expect(cart().addItem(strip)).toMatchObject({ clamped: true });
    expect(cart().items.map((item) => [item.unit_type, item.quantity])).toEqual([['parent', 2], ['child', 5]]);
    expect(takenBase(cart().items, 7)).toBe(25);
    expect(cart().updateQuantity(0, 3)).toMatchObject({ quantity: 2, clamped: true });
  });

  it('adds nothing when nothing is left', () => {
    cart().addItem(brufen({ quantity: 2 }));
    expect(cart().addItem(brufen({ batch_id: 9 }))).toMatchObject({ quantity: 0, clamped: true });
    expect(cart().items).toHaveLength(1);
  });

  it('changes a line from boxes to strips and back, with their prices', () => {
    cart().addItem(brufen({ quantity: 2 }));
    expect(cart().setUnit(0, 'child')).toMatchObject({ quantity: 2, clamped: false });
    expect(cart().items[0]).toMatchObject({ unit_type: 'child', unit_price: 200, cost_price: 150, quantity: 2 });
    cart().updateQuantity(0, 3);
    expect(cart().setUnit(0, 'parent')).toMatchObject({ quantity: 2, clamped: true });
    expect(cart().items[0]).toMatchObject({ unit_type: 'parent', unit_price: 2000, quantity: 2 });
  });

  it('makes one line of two that are the same after that', () => {
    cart().addItem(brufen());
    cart().addItem(brufen({ unit_type: 'child', unit_price: 200, quantity: 3 }));
    cart().setUnit(0, 'child');
    expect(cart().items.map((item) => [item.unit_type, item.quantity])).toEqual([['child', 4]]);
  });

  it('refuses a box where only strips are left', () => {
    cart().addItem(brufen({ stock_base: 6, unit_type: 'child', unit_price: 200 }));
    expect(cart().setUnit(0, 'parent')).toMatchObject({ quantity: 0, clamped: true });
    expect(cart().items[0].unit_type).toBe('child');
  });

  it('comes back after a restart with its discount and its customer', () => {
    cart().openFor(3);
    cart().addItem(brufen());
    cart().setExtras({ discount: 100, customer: 'Ahmed' });
    const { id } = cart();
    useCartStore.setState({ id: 'lost', items: [], extras: { discount: 0, customer: '', phone: '', notes: '' }, owner: null });
    expect(cart().openFor(3)).toBe(true);
    expect(cart()).toMatchObject({ id, extras: { discount: 100, customer: 'Ahmed', phone: '', notes: '' } });
  });

  it('is another sale when it is put back without its id', () => {
    cart().addItem(brufen());
    const { id, items } = cart();
    cart().load({ items });
    expect(cart().id).not.toBe(id);
    cart().load({ id, items, extras: { discount: 5 } });
    expect(cart()).toMatchObject({ id, extras: { discount: 5, customer: '' } });
    cart().clear();
    expect(cart().extras.discount).toBe(0);
  });

  it('knows what its goods were bought for', () => {
    expect(costOf([brufen({ quantity: 2 }), cartLine(1, { quantity: 3, cost_price: 7.5 })])).toBe(3022.5);
    expect(stockOf([])).toBe(0);
  });
});

describe('the scanner', () => {
  const typed = (reader: ScanReader, text: string, from: number, gap: number) => [...text, 'Enter'].map((key, i) => reader.key(key, from + i * gap).code).pop();

  it('is told apart from a person by its speed', () => {
    expect(typed(new ScanReader(), '6221155044102', 0, 12)).toBe('6221155044102');
    expect(typed(new ScanReader(), '6221155044102', 0, 90)).toBeNull();
    expect(typed(new ScanReader(), '12345', 0, 12)).toBeNull(); // too short for a barcode
  });

  it('can follow what a person has typed', () => {
    const reader = new ScanReader();
    expect(reader.key('p', 0).starts).toBe(true);
    expect(reader.key('6', 400).starts).toBe(true);
    expect(reader.key('2', 410).starts).toBe(false);
    expect(typed(reader, '21155044102', 420, 10)).toBe('6221155044102');
  });

  it('keeps capital letters', () => {
    const reader = new ScanReader();
    ['Shift', 'A', 'Shift', 'B', '1', '2', '3', '4'].forEach((key, i) => reader.key(key, i * 5));
    expect(reader.key('Enter', 45).code).toBe('AB1234');
  });

  it('may leave out the Enter, with a long number', () => {
    const reader = new ScanReader();
    [...'6221155044102'].forEach((key, i) => reader.key(key, i * 10));
    expect(reader.silence()).toBe('6221155044102');
    expect(reader.silence()).toBeNull();
    [...'1234567'].forEach((key, i) => reader.key(key, 1000 + i * 10));
    expect(reader.silence()).toBeNull();
  });
});

describe('paying', () => {
  const paid = (over: Partial<Payment>) => ({ ...NOTHING_PAID, ...over });

  it.each([[2400, [3000, 5000, 10_000]], [5000, [6000, 10_000, 20_000]], [47_300, [48_000, 50_000, 60_000]], [99_999, [100_000]]])('offers for %d the notes a customer may have', (total, amounts) => {
    expect(likelyAmounts(total)).toEqual(amounts);
  });

  it('says the change and what is missing', () => {
    expect(settle(2400, paid({}))).toEqual({ change: 0, short: 0, byBank: 0, missing: null });
    expect(settle(2400, paid({ received: 5000 }))).toMatchObject({ change: 2600, missing: null });
    expect(settle(2400, paid({ received: 2000 }))).toMatchObject({ change: 0, short: 400, missing: 'money' });
    expect(settle(0, paid({}))).toMatchObject({ missing: 'goods' });
  });

  it('asks for a transfer one thing after the other', () => {
    const bank = paid({ method: 'bank_transfer' });
    expect(settle(2400, bank)).toMatchObject({ byBank: 2400, missing: 'bank' });
    expect(settle(2400, { ...bank, bank: 'BOK', transfer: ' ' })).toMatchObject({ missing: 'transfer number' });
    expect(settle(2400, { ...bank, bank: 'BOK', transfer: '48213377' })).toMatchObject({ missing: null });
    expect(settle(2400, { ...bank, bank: 'BOK', transfer: '48213377', received: 3000 })).toMatchObject({ change: 600, missing: null });
  });

  it('shares a sale between cash and bank', () => {
    const both = paid({ method: 'mixed', bank: 'BOK', transfer: '48213377' });
    expect(settle(2400, both)).toMatchObject({ missing: 'cash part' });
    expect(settle(2400, { ...both, cashPart: 2400 })).toMatchObject({ missing: 'cash part' });
    expect(settle(2400, { ...both, cashPart: 1000 })).toMatchObject({ byBank: 1400, missing: null });
  });
});

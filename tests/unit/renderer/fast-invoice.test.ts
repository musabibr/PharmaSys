/** An invoice typed by hand: what follows from the little that is typed. */
import {
  addLines, amountOf, becomes, begunInvoices, blankLine, cancel, change, expiryOf, fold, fromItem, keepInvoice, keptInvoice, lineOfNeeded, lineOfProduct, marginOf,
  missing, newInvoice, newProductLine, next, open, packCost, packs, problemOf, sellPrice, smallPrice, toItem, toItems, typedQuantity, withKnown,
  type FastLine, type Field, type Pricing,
} from '@/components/purchases/fast-invoice';
import type { NeededItem, PurchaseMatchContext } from '@/api/types';

let saved: Record<string, string> = {};
beforeEach(() => {
  saved = {};
  (global as unknown as { localStorage: unknown }).localStorage = {
    getItem: (k: string) => saved[k] ?? null,
    setItem: (k: string, v: string) => { saved[k] = v; },
    removeItem: (k: string) => { delete saved[k]; },
  };
});
afterEach(() => { delete (global as unknown as { localStorage?: unknown }).localStorage; });

const pricing: Pricing = { markup: 20, packRule: null, childRule: null };
const amoxil = { id: 1, name: 'Amoxil', parent_unit: 'Box', child_unit: 'Strip', conversion_factor: 10, selling_price: 5500, selling_price_child: 600 };
const context = (values: Partial<PurchaseMatchContext> = {}) => ({ product_id: 1, last_cost_parent: 4000, price: 5500, price_child: 600, ...values }) as PurchaseMatchContext;
const type = (l: FastLine, values: Partial<Record<Field | 'unit', string>>) =>
  Object.entries(values).reduce((line, [field, value]) => change(line, field as Field, value!), l);
const known = (values: Partial<Record<Field | 'unit', string>> = {}) => type(withKnown(lineOfProduct(amoxil), context()), values);
const need = (values: Partial<NeededItem> = {}) => ({ id: 7, product_id: 1, name: 'Amoxil', quantity: 20, unit: 'parent', parent_unit: 'Box', child_unit: 'Strip', conversion_factor: 10, ...values }) as NeededItem;

describe('a line', () => {
  it('starts with the last cost, so that often only quantity and expiry are typed', () => {
    const l = known({ quantity: '20', expiry: '06/28' });
    expect([l.price, amountOf(l), sellPrice(l, pricing), smallPrice(l, pricing), marginOf(l, pricing)]).toEqual(['4000', 80000, 5500, 600, 38]);
    expect([expiryOf(l), problemOf(l)]).toEqual(['2028-06-30', null]);
  });

  it('takes free goods, whose cost is shared over all', () => {
    expect(['20+2', '٢٠+٢', '20 + 2x', '020', '+3+4'].map(typedQuantity)).toEqual(['20+2', '20+2', '20+2', '20', '+34']);
    const l = known({ quantity: '20+5' });
    expect([packs(l), amountOf(l), packCost(l)]).toEqual([25, 80000, 3200]);
  });

  it('counts small units as well', () => {
    const l = known({ quantity: '15', unit: 'child' });
    expect([l.price, packs(l), amountOf(l), packCost(l)]).toEqual(['400', 1.5, 6000, 4000]);
    expect(change(l, 'unit', 'parent').price).toBe('4000');
  });

  it('works out the price from the amount, which stays as it is on the paper', () => {
    const l = known({ quantity: '3', amount: '10000' });
    expect([l.price, amountOf(l)]).toEqual(['3333.333', 10000]);
    expect(change(l, 'price', '3400')).toMatchObject({ amount: '', price: '3400' });
    // Another quantity afterwards: the price stays, the amount follows.
    expect(amountOf(change(l, 'quantity', '6'))).toBe(20000);
  });

  it('keeps the margin when the cost changes, and never sells below cost', () => {
    expect(sellPrice(known({ quantity: '1', price: '8000' }), pricing)).toBe(11000);
    const loss = withKnown(lineOfProduct(amoxil), context({ price: 3000 }));
    expect(sellPrice(type(loss, { quantity: '1', price: '5000' }), pricing)).toBe(6000);
    expect(sellPrice(newProductLine({ name: 'New', quantity: '1', price: '1000' }), pricing)).toBe(1200);
  });

  it('gives way to typed prices and margins', () => {
    const l = known({ quantity: '1', sell: '6000' });
    expect([sellPrice(l, pricing), smallPrice(l, pricing), marginOf(l, pricing)]).toEqual([6000, 600, 50]);
    expect(sellPrice(change(l, 'margin', '25'), pricing)).toBe(5000);
    expect(sellPrice(change(l, 'sell', ''), pricing)).toBe(5500);
    expect(smallPrice(change(l, 'small', '650'), pricing)).toBe(650);
  });

  it('says what is missing', () => {
    const field = (l: FastLine) => problemOf(l)?.field;
    expect(field(newProductLine())).toBe('name');
    expect(field(newProductLine({ name: 'New' }))).toBe('per');
    expect(field(known())).toBe('quantity');
    expect(field(lineOfProduct({ ...amoxil }))).toBe('quantity');
    expect(field(type(lineOfProduct(amoxil), { quantity: '2' }))).toBe('price');
    expect(field(known({ quantity: '2', expiry: '13/28' }))).toBe('expiry');
    expect(field(known({ quantity: '2', expiry: '01/20' }))).toBe('expiry');
  });
});

describe('the list', () => {
  it('gives the quantity to start with', () => {
    expect(lineOfNeeded(need(), [])).toMatchObject({ productId: 1, quantity: '20', unit: 'parent', wanted: { id: 7 } });
    expect(lineOfProduct(amoxil, [need({ quantity: null })])).toMatchObject({ quantity: '', wanted: { id: 7 } });
    expect(lineOfNeeded(need({ product_id: null, name: 'Drops', parent_unit: 'Bottle', quantity: 3 }), [])).toMatchObject({ productId: null, name: 'Drops', childUnit: '', quantity: '3' });
  });

  it('knows what didn\'t come, in the units it can be said in', () => {
    const line = (quantity: string, unit = 'parent') => type(lineOfNeeded(need(), []), { quantity, unit });
    const left = (l: FastLine) => missing(l, [l]);
    expect([left(line('20')), left(line('25')), left(line(''))]).toEqual([null, null, null]);
    expect(left(line('12'))).toEqual({ quantity: 8, unit: 'parent' });
    expect(left(line('15', 'child'))).toEqual({ quantity: 185, unit: 'child' });
  });

  it('keeps the rest only when somebody wants that, and says it once', () => {
    const first = type(lineOfNeeded(need(), []), { quantity: '5', price: '10' });
    const second = type(lineOfProduct(amoxil), { quantity: '6', price: '10' }); // with another expiry
    expect(toItems([first, second], pricing).map((i) => i.keep_needed)).toEqual([undefined, undefined]);
    expect(toItems([{ ...first, keep: true }, second], pricing).map((i) => i.keep_needed)).toEqual([undefined, { quantity: 9, unit: 'parent' }]);
  });

  it('is found again when a typed name turns out to be a product', () => {
    const typed = newProductLine({ name: 'Amoxill', quantity: '', expiry: '06/28' });
    expect(becomes(typed, amoxil, [need()])).toMatchObject({ productId: 1, name: 'Amoxil', per: '10', quantity: '20', expiry: '06/28', key: typed.key });
  });
});

describe('going through it', () => {
  const [a, b] = [known({ quantity: '1' }), newProductLine({ name: 'B' })];
  const start = addLines(newInvoice(), [a, b]);

  it('opens one line after the other', () => {
    expect(start.open).toBe(a.key);
    const second = next(start);
    expect([second.open, second.lines[0].seen]).toEqual([b.key, true]);
    expect(next(second).open).toBeNull();
  });

  it('takes back a line that was added by accident, and changes to an older one', () => {
    expect(cancel(start).lines).toEqual([b]);
    const again = open(next(next(start)), a.key);
    const changed = { ...again, lines: again.lines.map((l) => (l.key === a.key ? change(l, 'quantity', '99') : l)) };
    expect(cancel(changed)).toMatchObject({ open: null, lines: [{ quantity: '1' }, { name: 'B' }] });
  });

  it('drops a new product in which nothing was typed', () => {
    expect(fold(addLines(newInvoice(), [blankLine({ childUnit: 'Strip' })])).lines).toEqual([]);
  });

  it('is still there after the window was closed', () => {
    const invoice = { ...start, hasSupplier: true };
    keepInvoice(invoice);
    expect(keptInvoice(pricing)).toEqual(invoice);
    keepInvoice(null);
    expect(keptInvoice(pricing)).toBeNull();
  });

  it('takes over an invoice that was held in the form of earlier versions', () => {
    localStorage.setItem('pharmasys_purchase_draft_manual', JSON.stringify({ supplierId: 3, invoiceRef: 'A1', manualMode: 'items', manualItems: [toItem(known({ quantity: '4', expiry: '06/28' }), pricing)] }));
    const invoice = keptInvoice(pricing)!;
    expect(invoice).toMatchObject({ hasSupplier: true, details: { supplierId: 3, invoiceRef: 'A1' } });
    expect(invoice.lines).toMatchObject([{ productId: 1, quantity: '4', price: '4000', expiry: '06/28', per: '10' }]);
    expect(localStorage.getItem('pharmasys_purchase_draft_manual')).toBeNull();
    keepInvoice(null);
  });

  it('is known to have been begun, typed or from a file', () => {
    expect(begunInvoices()).toEqual({ typed: false, file: false });
    localStorage.setItem('pharmasys_purchase_draft', JSON.stringify({ step: 'review', importItems: [{ name: 'Amoxil' }] }));
    expect(begunInvoices()).toEqual({ typed: false, file: true });
    localStorage.setItem('pharmasys_purchase_draft_manual', JSON.stringify({ invoiceRef: 'A1' }));
    expect(begunInvoices()).toEqual({ typed: true, file: true });
    localStorage.removeItem('pharmasys_purchase_draft_manual');
    localStorage.setItem('pharmasys_purchase_draft', JSON.stringify({ invoiceRef: 'A1', importItems: [] }));
    expect(begunInvoices()).toEqual({ typed: true, file: false }); // typed on the import screen of earlier versions
  });
});

describe('the long form', () => {
  it('leaves alone what was not changed there', () => {
    const l = known({ quantity: '20+2', expiry: '06/28' });
    expect(fromItem({ ...toItem(l, pricing), genericName: 'Amoxicillin' }, l, amoxil, pricing)).toEqual({ ...l, genericName: 'Amoxicillin' });
    expect(fromItem({ ...toItem(l, pricing), quantity: 1.5 }, l, amoxil, pricing)).toMatchObject({ quantity: '15', unit: 'child' });
  });
});

import { filledIn, newDetails, newInstallment, paymentInput, paymentProblem, stillOpen, withLastCorrected, type PurchaseDetails } from '@/components/purchases/purchase-details';
import { clearDraft, readDraft, writeDraft, type PurchaseDraft } from '@/components/purchases/purchase-draft';
import { readPurchaseFile } from '@/components/purchases/purchase-file';
import { matchLine, newLine } from '@/components/purchases/lines';

const t = (key: string, values: Record<string, unknown> = {}) => key.replace(/\{\{(\w+)\}\}/g, (_, name) => String(values[name]));
const details = (values: Partial<PurchaseDetails> = {}) => newDetails({ purchaseDate: '2026-12-05', installments: [newInstallment({ dueDate: '2027-01-31', amount: 1000 })], ...values });

describe('the payment of a purchase', () => {
  const problem = (values: Partial<PurchaseDetails>, total = 1000) => paymentProblem(details(values), total, t);

  it('has to cover the total, no more and no less', () => {
    expect(problem({})).toBeNull();
    expect(problem({}, 1001)).toBe('Installment amounts do not cover the invoice total');
    expect(problem({}, 900)).toBe('Installment amounts exceed invoice total by 100 SDG');
    expect(problem({ initialPayment: 400, installments: [newInstallment({ dueDate: '2027-01-31', amount: 600 })] })).toBeNull();
  });

  it('needs a date and an amount for every instalment', () => {
    expect(problem({ installments: [] })).toBe('At least one installment is required');
    expect(problem({ installments: [newInstallment({ amount: 1000 })] })).toBe('Installment 1 is missing a due date');
    expect(problem({ installments: [newInstallment({ dueDate: '2027-01-31' }), newInstallment({ dueDate: '2027-02-28' })] }, 1)).toBe('Installment 1 amount must be greater than 0');
    expect(problem({ initialPayment: 1000, installments: [] })).toBeNull(); // all paid already
  });

  it('fills in what is left where no amount was typed', () => {
    const open = (n: number, ...typed: number[]) => details({
      initialPayment: 5_000_000, installments: [...typed, ...Array(n).fill(0)].map(amount => newInstallment({ dueDate: '2027-01-31', amount })),
    });
    const amounts = (d: PurchaseDetails, total: number) => filledIn(d, total).map(i => i.amount);
    expect(amounts(open(1, 513_131), 100_000_000)).toEqual([513_131, 94_486_869]);
    expect(amounts(open(3), 5_001_000)).toEqual([333, 333, 334]);
    expect(stillOpen(open(3), 5_001_000)).toBe(0);
    expect(paymentProblem(open(1, 513_131), 100_000_000, t)).toBeNull();
    expect(paymentInput(open(1, 513_131), 100_000_000).payment_plan!.installments!.map(i => i.amount)).toEqual([5_000_000, 513_131, 94_486_869]);
    // Nothing is left for the empty one: it is not needed, whatever is missing in it.
    expect(paymentProblem(details({ initialPayment: 1000, installments: [newInstallment()] }), 1000, t)).toBeNull();
  });

  it('corrects the last instalment by what is missing or too much', () => {
    const two = details({ installments: [300, 500].map(amount => newInstallment({ dueDate: '2027-01-31', amount })) });
    const last = (total: number) => withLastCorrected(two, total)?.map(i => i.amount);
    expect(last(1000)).toEqual([300, 700]);
    expect(last(700)).toEqual([300, 400]);
    expect(last(300)).toBeUndefined();
  });

  it('can leave the schedule for later, but not pay more than the total', () => {
    expect(problem({ deferInstallments: true, installments: [] })).toBeNull();
    expect(problem({ deferInstallments: true, initialPayment: 1200 })).toBe('Installment amounts exceed invoice total by 200 SDG');
  });

  it('needs a reference for bank transfers', () => {
    const missing = 'Reference number is required for bank transfers';
    expect(problem({ paymentType: 'full', paymentMethod: 'bank_transfer', bankReference: ' ' })).toBe(missing);
    expect(problem({ paymentType: 'full', paymentMethod: 'bank_transfer', bankReference: 'TR-1' })).toBeNull();
    expect(problem({ initialPayment: 1000, initialPayMethod: 'bank_transfer', installments: [] })).toBe(missing);
    expect(problem({ initialPayMethod: 'bank_transfer' })).toBeNull(); // nothing is paid yet
  });

  it('is sent as one payment, or as instalments with what is paid already first', () => {
    expect(paymentInput(details({ paymentType: 'full', paymentMethod: 'bank_transfer', bankReference: ' TR-1 ' }), 1000))
      .toEqual({ payment_plan: { type: 'full', payment_method: 'bank_transfer', reference_number: 'TR-1' } });
    expect(paymentInput(details({ paymentType: 'full', bankReference: 'left over' }), 1000).payment_plan).toMatchObject({ payment_method: 'cash', reference_number: undefined });
    expect(paymentInput(details({ initialPayment: 400, installments: [newInstallment({ dueDate: '2027-01-31', amount: 600 })] }), 1000)).toEqual({
      payment_plan: { type: 'installments', installments: [{ due_date: '2026-12-05', amount: 400 }, { due_date: '2027-01-31', amount: 600 }] },
      initial_payment: { amount: 400, payment_method: 'cash', reference_number: undefined },
    });
    expect(paymentInput(details(), 1000)).toEqual({ payment_plan: { type: 'installments', installments: [{ due_date: '2027-01-31', amount: 1000 }] }, initial_payment: undefined });
  });

  it('is one instalment for the rest while the schedule is still to be made', () => {
    expect(paymentInput(details({ deferInstallments: true, initialPayment: 400 }), 1000).payment_plan)
      .toEqual({ type: 'installments', installments: [{ due_date: '2026-12-05', amount: 400 }, { due_date: '2026-12-05', amount: 600 }] });
    expect(paymentInput(details({ deferInstallments: true, initialPayment: 1000 }), 1000).payment_plan)
      .toEqual({ type: 'installments', installments: [{ due_date: '2026-12-05', amount: 1000 }] });
  });
});

describe('a purchase kept for later', () => {
  let saved: Record<string, string>;
  beforeEach(() => {
    saved = {};
    (global as unknown as { localStorage: unknown }).localStorage = {
      getItem: (k: string) => saved[k] ?? null, setItem: (k: string, v: string) => { saved[k] = v; }, removeItem: (k: string) => { delete saved[k]; },
    };
  });
  afterEach(() => { delete (global as unknown as { localStorage?: unknown }).localStorage; });

  const line = newLine({ name: 'Zinc', quantity: 2, costPerParent: 100 });
  const draft: Omit<PurchaseDraft, 'savedAt'> = {
    ...details({ supplierId: 3 }), step: 'review', pdfFileName: 'a.pdf', importItems: [line], matchedItems: [], parkedKeys: [line._key], editedKeys: [], matchMarkup: 25, manualItems: [], manualMode: 'total',
  };

  it('comes back as it was, the imported and the hand-typed one apart', () => {
    writeDraft(false, draft);
    expect(readDraft(false)).toEqual({ ...draft, savedAt: expect.stringMatching(/^20/) });
    expect(readDraft(true)).toBeNull();
    clearDraft(false);
    expect(readDraft(false)).toBeNull();
  });

  it('stays while the other one is saved or discarded', () => {
    writeDraft(false, draft);
    writeDraft(true, draft);
    clearDraft(true);
    expect([readDraft(false), readDraft(true)]).toEqual([expect.objectContaining({ pdfFileName: 'a.pdf' }), null]);
  });

  it('is not offered when nothing was entered', () => {
    writeDraft(true, { ...draft, ...newDetails(), importItems: [], parkedKeys: [] });
    expect(readDraft(true)).toBeNull();
    writeDraft(true, { ...draft, ...newDetails({ notes: 'call them' }), importItems: [], parkedKeys: [] });
    expect(readDraft(true)).not.toBeNull();
  });

  it('can be one of an earlier version, or damaged', () => {
    saved.pharmasys_purchase_draft_manual = JSON.stringify({ step: 'details', manualItems: [{ _key: 'm1', productId: 7, productName: 'Zinc', quantity: 2, costPerParent: 100 }], invoiceRef: 'INV-1', savedAt: 'then' });
    expect(readDraft(true)).toMatchObject({ step: 'details', invoiceRef: 'INV-1', alertDays: 7, paymentType: 'installments', importItems: [], manualMode: 'total', manualItems: [{ name: 'Zinc', matchType: 'existing', matchedProductId: 7 }] });
    saved.pharmasys_purchase_draft = '{half';
    expect(readDraft(false)).toBeNull();
  });

  it('does without storage', () => {
    delete (global as unknown as { localStorage?: unknown }).localStorage;
    expect(() => { writeDraft(false, draft); clearDraft(false); }).not.toThrow();
    expect(readDraft(false)).toBeNull();
  });

  it('keeps the product a line was matched to', () => {
    const matched = matchLine(line, { id: 7, name: 'Zinc Forte' });
    writeDraft(false, { ...draft, step: 'match', matchedItems: [matched] });
    expect(readDraft(false)!.matchedItems).toEqual([JSON.parse(JSON.stringify(matched))]);
  });
});

describe('an invoice file', () => {
  const file = {
    _type: 'pharmasys_purchase', supplier_name: 'Khartoum Medical', invoice_reference: 'INV-1', purchase_date: '2026-12-05', alert_days_before: 0, notes: 'first',
    items: [{ product_name: 'Zinc', generic_name: 'gen', category_name: 'Vitamins', parent_unit: 'Box', child_unit: 'Strip', conversion_factor: 3, quantity: 2.5, cost_per_parent: 100.5, selling_price_parent: 150, selling_price_child: 50, expiry_date: '05/28' }, {}],
    payment_plan: { type: 'installments', installments: [{ due_date: '2027-01-31', amount: 100 }] },
  };

  it('gives the lines and what is known about the purchase', () => {
    const read = readPurchaseFile(JSON.stringify(file))!;
    expect(read.supplierName).toBe('Khartoum Medical');
    expect(read.lines[0]).toMatchObject({ name: 'Zinc', genericName: 'gen', categoryName: 'Vitamins', childUnit: 'Strip', convFactor: 3, quantity: 2.5, costPerParent: 100.5, sellPrice: 150, sellPriceChild: 50, expiryDate: '2028-05-31' });
    expect(read.lines[1]).toMatchObject({ name: '', parentUnit: 'Unit', convFactor: 1, quantity: 0, expiryDate: '' });
    expect(read.details).toMatchObject({ invoiceRef: 'INV-1', purchaseDate: '2026-12-05', alertDays: 0, notes: 'first', paymentType: 'installments', installments: [{ dueDate: '2027-01-31', amount: 100 }] });
  });

  it('leaves what it does not say as it was entered', () => {
    expect(readPurchaseFile('{"_type":"pharmasys_purchase"}')).toEqual({ lines: [], details: {}, supplierName: null });
  });

  it('has to be one of ours', () => {
    expect(readPurchaseFile('{"items":[]}')).toBeNull();
    expect(readPurchaseFile('null')).toBeNull();
    expect(() => readPurchaseFile('not json')).toThrow();
  });
});

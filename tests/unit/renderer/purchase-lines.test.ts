import {
  applyMarkup, categoryOptions, changeCost, changeLine, changeWithMarkup, editedParkedLine, isComplete, linesFromPdf, linesTotal, matchLine, newLine,
  parkedLineToRaw, productDetails, readParkedLine, readTypedLines, suggestedPrices, toPurchaseItem, typedLine, withMarkup,
  type ImportItem, type MatchedItem,
} from '@/components/purchases/lines';

const line: MatchedItem = {
  _key: 'k1', name: 'ZN FRT 20s', genericName: 'Zinc', barcode: '622', categoryName: 'Vitamins', invoiceCategory: 'Vitamins',
  usageInstructions: 'after food', expiryDate: '05/28', batchNumber: 'B1', parentUnit: 'Box', childUnit: 'Strip', convFactor: 3,
  quantity: 6.666667, costPerParent: 3000.5, sellPrice: 4000, sellPriceChild: 1333,
  matchType: 'existing', matchedProductId: 7, matchedProductName: 'Zinc Forte',
};
const received = { quantity: 6.666667, cost_per_parent: 3000.5, selling_price_parent: 4000, selling_price_child: 1333, expiry_date: '2028-05-31', batch_number: 'B1' };
const units = { parent_unit: 'Box', child_unit: 'Strip', conversion_factor: 3 };

describe('what is sent for a line', () => {
  it('names the product it was matched to, and the units it is written in', () => {
    expect(toPurchaseItem(line)).toEqual({ product_id: 7, barcode: '622', generic_name: 'Zinc', category_name: 'Vitamins', line_units: units, ...received });
  });

  it('describes a new product completely', () => {
    expect(toPurchaseItem({ ...line, matchType: 'new', matchedProductId: null })).toEqual({
      new_product: { name: 'ZN FRT 20s', generic_name: 'Zinc', usage_instructions: 'after food', category_name: 'Vitamins', barcode: '622', ...units }, ...received,
    });
  });

  it('gives no small-unit price without a small unit, and passes on an expiry it cannot read', () => {
    expect(toPurchaseItem({ ...line, childUnit: '', convFactor: 1, expiryDate: ' soon ' })).toMatchObject({ selling_price_child: undefined, expiry_date: 'soon' });
  });
});

describe('a parked line', () => {
  const parked = readParkedLine(parkedLineToRaw(line), 'ask the supplier');

  it('is read back as it was, with its notes', () => {
    expect(parked).toEqual({ ...line, notes: 'ask the supplier' });
    expect(JSON.parse(parkedLineToRaw(parked))).not.toHaveProperty('notes'); // kept in their own column
  });

  it('keeps its product through an edit, unless it gets another name', () => {
    expect(editedParkedLine(parked, { ...parked, quantity: 5 })).toMatchObject({ quantity: 5, matchType: 'existing', matchedProductId: 7 });
    expect(editedParkedLine(parked, { ...parked, name: 'Zinc Plus' })).toMatchObject({ matchType: 'new', matchedProductId: null, matchedProductName: '' });
    expect(toPurchaseItem(editedParkedLine(parked, { ...parked, categoryName: 'Minerals' }))).toMatchObject({ product_id: 7, category_name: 'Minerals' });
  });

  it('can be one that an older version stored, or damaged', () => {
    expect(readParkedLine('{"name":"Old","quantity":3,"costPerParent":10}', null)).toMatchObject({ name: 'Old', quantity: 3, convFactor: 1, parentUnit: 'Unit', matchType: 'new', matchedProductId: null, notes: '' });
    expect(readParkedLine('not json', null)).toMatchObject({ name: '', quantity: 1 });
    expect(readParkedLine('null', null)).toMatchObject({ name: '' });
  });
});

describe('changing a line by hand', () => {
  const box: ImportItem = { ...line, convFactor: 10, costPerParent: 1000, sellPrice: 1250, sellPriceChild: 125 };

  it('shows what an empty price will be: cost plus markup, and its share for the small unit', () => {
    expect(suggestedPrices({ ...box, sellPrice: 0 }, 20)).toEqual({ pack: 1200, small: 120 });
    expect(suggestedPrices(box, 20)).toEqual({ pack: 1200, small: 125 });
    expect(suggestedPrices({ ...box, childUnit: '', convFactor: 1 }, 20).small).toBe(0);
  });

  it('works out the small unit\'s price from the pack\'s, in whole SDG', () => {
    expect(changeLine(box, 'sellPrice', 1299).sellPriceChild).toBe(129);
    expect(changeLine(box, 'convFactor', 3).sellPriceChild).toBe(416);
    expect(changeLine(box, 'childUnit', '')).toMatchObject({ convFactor: 1, sellPriceChild: 0 });
    expect(changeLine(box, 'quantity', 5)).toEqual({ ...box, quantity: 5 });
  });

  it('keeps the markup when the cost changes, also a cost with decimals', () => {
    const state = withMarkup(box, 20);
    expect(state.markup).toBe(25);
    const cheaper = changeWithMarkup(state, 'costPerParent', 800.5);
    expect(cheaper).toMatchObject({ markup: 25, line: { costPerParent: 800.5, sellPrice: 1001, sellPriceChild: 100 } });
    // An emptied field, on the way to another cost, leaves the price alone.
    expect(changeWithMarkup(cheaper, 'costPerParent', 0)).toMatchObject({ markup: 25, line: { sellPrice: 1001 } });
  });

  it('shows the markup of a typed price, and the usual one without cost or price', () => {
    expect(changeWithMarkup(withMarkup(box, 20), 'sellPrice', 1500).markup).toBe(50);
    expect(changeWithMarkup(withMarkup(box, 20), 'sellPrice', 900).markup).toBe(-10);
    expect(changeWithMarkup(withMarkup(box, 20), 'sellPrice', 0).markup).toBe(25);
    expect(withMarkup({ ...box, costPerParent: 0 }, 20).markup).toBe(20);
    expect(applyMarkup(withMarkup(box, 20), 30).line).toMatchObject({ sellPrice: 1300, sellPriceChild: 130 });
  });

  it('sets the pack\'s price from the small unit\'s only when asked to', () => {
    expect(changeWithMarkup(withMarkup(box, 20), 'sellPriceChild', 150).line).toMatchObject({ sellPrice: 1250, sellPriceChild: 150 });
    expect(changeWithMarkup(withMarkup(box, 20), 'sellPriceChild', 150, true)).toMatchObject({ markup: 50, line: { sellPrice: 1500, sellPriceChild: 150 } });
  });

  describe('a cost typed in the table', () => {
    const typed = (from: ImportItem, ...costs: number[]) => costs.reduce((l, cost) => changeCost(l, cost, 20), from);
    const empty = newLine({ childUnit: 'Strip', convFactor: 10 });

    it('fills the price from the whole cost, not from its first digit', () => {
      expect(typed(empty, 1, 12, 120, 1200)).toMatchObject({ costPerParent: 1200, sellPrice: 1440, sellPriceChild: 144 });
      expect(typed(empty, 1, 12, 120, 12, 1, 0, 5, 50, 500)).toMatchObject({ sellPrice: 600, sellPriceChild: 60 });
    });

    it('leaves a price that was typed or came with the invoice', () => {
      expect(typed(box, 2, 20, 200, 2000)).toMatchObject({ costPerParent: 2000, sellPrice: 1250, sellPriceChild: 125 });
      expect(changeCost(changeLine(typed(empty, 1200), 'sellPrice', 1500), 1300, 20).sellPrice).toBe(1500);
    });

    it('works without a markup, and with decimals', () => {
      expect(changeCost(changeCost(empty, 1, 0), 15, 0).sellPrice).toBe(15);
      expect(typed(empty, 1, 1.2, 1.25).sellPrice).toBe(2);
    });
  });

  it('offers the categories that only the invoice knows', () => {
    expect(categoryOptions([{ name: 'Syrups' }], [{ categoryName: 'Vitamins' }, { categoryName: 'Syrups' }, { categoryName: '' }]))
      .toEqual([{ value: 'Syrups', label: 'Syrups' }, { value: 'Vitamins', label: 'Vitamins' }]);
  });
});

describe('lines read from a PDF', () => {
  const row = { row_number: 1, name: 'Zinc Forte', generic_name: 'Zinc', category: 'Vitamins', code: '622', expiry_date: '05/28', parent_unit: 'Box', child_unit: 'Strip', conversion_factor: 3, quantity: 2, cost_per_parent: 1000.5 };

  it('take everything the PDF gives, with prices at the usual markup', () => {
    const [read] = linesFromPdf([row as never], 20);
    expect(read).toMatchObject({
      name: 'Zinc Forte', genericName: 'Zinc', categoryName: 'Vitamins', barcode: '622', expiryDate: '2028-05-31',
      parentUnit: 'Box', childUnit: 'Strip', convFactor: 3, quantity: 2, costPerParent: 1000.5, sellPrice: 1201, sellPriceChild: 400,
    });
    expect(read.batchNumber).toMatch(/^BN-\d{8}-\d{3}$/);
  });

  it('keep an expiry that cannot be read, so the line is flagged', () => {
    const [bad, none] = linesFromPdf([{ ...row, expiry_date: '13/27' }, { ...row, expiry_date: '' }] as never[], 20);
    expect(bad.expiryDate).toBe('13/27');
    expect([isComplete(bad), isComplete(none)]).toEqual([false, true]);
  });
});

it('adds lines up as the server does, each rounded to whole SDG', () => {
  expect(linesTotal([newLine({ quantity: 3, costPerParent: 0.5 }), newLine({ quantity: 1, costPerParent: 0.5 })])).toBe(3);
});

describe('matching a line', () => {
  const product = { id: 7, name: 'Zinc Forte', category_name: 'Minerals' };
  const fromInvoice = newLine({ name: 'ZN FRT 20s', categoryName: 'Vitamins' });

  it('takes the product\'s category, and remembers the invoice\'s for a product without one', () => {
    expect(matchLine(fromInvoice, product)).toMatchObject({ matchType: 'existing', matchedProductId: 7, matchedProductName: 'Zinc Forte', categoryName: 'Minerals', invoiceCategory: 'Vitamins' });
    expect(matchLine(fromInvoice, { ...product, category_name: undefined }).categoryName).toBe('Vitamins');
  });

  it('gives the invoice\'s category back when it becomes a new product after all', () => {
    const decided = { ...matchLine(fromInvoice, product), pick: { countsIn: 'child' } as never };
    expect(matchLine(decided, undefined)).toMatchObject({ matchType: 'new', matchedProductId: null, matchedProductName: '', categoryName: 'Vitamins', pick: undefined });
  });
});

describe('a line typed by hand', () => {
  const typed = newLine({ name: 'Zinc Forte', genericName: 'Zinc', usageInstructions: 'after food', categoryName: 'Vitamins', quantity: 2, costPerParent: 100, sellPrice: 150 });

  it('sends everything that was typed, for a new product and for an existing one', () => {
    expect(toPurchaseItem(typedLine(typed, undefined)).new_product).toMatchObject({ name: 'Zinc Forte', generic_name: 'Zinc', usage_instructions: 'after food', category_name: 'Vitamins' });
    expect(toPurchaseItem(typedLine(typed, { id: 7, name: 'Zinc Forte' }))).toMatchObject({ product_id: 7, generic_name: 'Zinc', category_name: 'Vitamins' });
  });

  it('starts from the product it is for', () => {
    expect(newLine({ ...productDetails({ name: 'Zinc', parent_unit: 'Box', child_unit: 'Strip', conversion_factor: 3, selling_price: 900, selling_price_child: 300 }), quantity: 1 }))
      .toMatchObject({ name: 'Zinc', childUnit: 'Strip', convFactor: 3, sellPrice: 900, sellPriceChild: 300, quantity: 1, batchNumber: '' });
    expect(newLine({ ...productDetails({ name: 'New thing' }) })).toMatchObject({ name: 'New thing', parentUnit: 'Box', childUnit: '', convFactor: 1, sellPrice: 0 });
  });

  it('is read from an invoice held by an earlier version', () => {
    const old = { _key: 'm1', productId: 7, productName: 'Zinc Forte', quantity: 2, costPerParent: 100, sellPrice: 150, sellPriceChild: 0, expiryDate: '2028-05', batchNumber: 'B1', barcode: '622', parentUnit: 'Box', childUnit: '', convFactor: 1, categoryName: '' };
    const [existing, fresh, current] = readTypedLines([old, { ...old, _key: 'm2', productId: null }, typedLine(typed, undefined)]);
    expect(existing).toMatchObject({ _key: 'm1', name: 'Zinc Forte', matchType: 'existing', matchedProductId: 7, quantity: 2, batchNumber: 'B1', genericName: '' });
    expect(fresh).toMatchObject({ _key: 'm2', name: 'Zinc Forte', matchType: 'new', matchedProductId: null });
    expect(current).toEqual(typedLine(typed, undefined));
  });
});

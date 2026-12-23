import { editedParkedLine, parkedLineToRaw, readParkedLine, toPurchaseItem, type MatchedItem } from '@/components/purchases/lines';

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

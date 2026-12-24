import {
  unitKey, sameUnit, unitsDiffer, keptUnits, namedUnit, guessCountsIn, toReceivingUnits, markupPct,
  suggestSellChoice, suggestRescale, stockAfter, priceInUnits, invoiceHasUnits,
  pickForExisting, pickForNew, evaluatePick, lineBasis, restateLine, productFinder,
  type InvoiceLine, type ProductNow, type PriceRules,
} from '@core/common/purchase-match';
import { priceFromMarkup } from '@core/common/batch-prices';
import { BUILT_IN_ROUNDING_RULES } from '@core/common/price-rounding';

const box10 = { parentUnit: 'Box', childUnit: 'Strip', convFactor: 10 };

describe('purchase match decisions', () => {
  it('treats spellings of the same unit as one', () => {
    expect(unitKey('Bottl.')).toBe('bottle');
    expect(sameUnit('bott', 'Bottle')).toBe(true);
    expect(sameUnit('pcs', 'Piece')).toBe(true);
    expect(sameUnit('Box', 'Strip')).toBe(false);
    expect(sameUnit('', '')).toBe(false);
    expect(unitsDiffer({ parentUnit: 'box', childUnit: '', convFactor: 7 }, { parentUnit: 'Box', childUnit: '', convFactor: 1 })).toBe(false);
    expect(unitsDiffer(box10, { ...box10, convFactor: 3 })).toBe(true);
  });

  it('has one name for a box', () => {
    expect(['Box', 'boxes', 'صندوق', 'صناديق', 'علبة'].map(unitKey)).toEqual(Array(5).fill('box'));
    expect(keptUnits('علبة', 'Strip')).toEqual({ parentUnit: 'Box', childUnit: 'Strip' });
    expect(keptUnits('Carton', ' العلب ')).toEqual({ parentUnit: 'Carton', childUnit: 'Box' });
    // Two units can't share a name: "1 box + 3 box" would say nothing.
    expect(keptUnits('صندوق', 'علبة')).toEqual({ parentUnit: 'صندوق', childUnit: 'Pack' });
    expect(keptUnits('كرتونة', 'شريط')).toEqual({ parentUnit: 'كرتونة', childUnit: 'شريط' });
  });

  it('tells a carton from the boxes in it', () => {
    const carton = { parentUnit: 'Carton', childUnit: 'Box', convFactor: 10 };
    expect(namedUnit('box', carton)).toBe('child');
    expect(namedUnit('Carton', carton)).toBe('parent');
    expect(namedUnit('boxes', carton)).toBe('parent');
    expect(namedUnit('strip', carton)).toBeNull();
    // Read as cartons, 20 boxes would come into stock as 200.
    expect(guessCountsIn({ unit: 'Box', cost: 600 }, carton, 6000)).toEqual({ countsIn: 'child', reason: 'unit-name' });
  });

  it('reads which unit the invoice counts: by name, then by price, else packs', () => {
    expect(guessCountsIn({ unit: 'strip', cost: 600 }, box10, null)).toEqual({ countsIn: 'child', reason: 'unit-name' });
    expect(guessCountsIn({ unit: 'box', cost: 600 }, box10, 6000)).toEqual({ countsIn: 'parent', reason: 'unit-name' });
    // "unit" says nothing; 600 is a strip's price when a box last cost 6,000.
    expect(guessCountsIn({ unit: 'unit', cost: 600 }, box10, 6000)).toEqual({ countsIn: 'child', reason: 'price' });
    expect(guessCountsIn({ unit: 'unit', cost: 6400 }, box10, 6000)).toEqual({ countsIn: 'parent', reason: 'price' });
    // Neither close: stay with packs.
    expect(guessCountsIn({ unit: 'unit', cost: 2000 }, box10, 6000)).toEqual({ countsIn: 'parent', reason: 'default' });
    expect(guessCountsIn({ unit: 'strip', cost: 600 }, { parentUnit: 'Box', childUnit: '', convFactor: 1 }, null).countsIn).toBe('parent');
  });

  it('converts single units into packs, keeping the line value', () => {
    expect(toReceivingUnits(25, 600, 'child', 10)).toEqual({ quantity: 2.5, costPerParent: 6000 });
    expect(toReceivingUnits(25, 600, 'parent', 10)).toEqual({ quantity: 25, costPerParent: 600 });
    const thirds = toReceivingUnits(10, 2682.75, 'child', 3);
    expect(Math.round(thirds.quantity * 3)).toBe(10);
    expect(Math.round(thirds.quantity * thirds.costPerParent * 100) / 100).toBeCloseTo(26827.5, 1);
  });

  it('works markup both ways', () => {
    expect(markupPct(7200, 6000)).toBe(20);
    expect(markupPct(7000, 0)).toBeNull();
    expect(priceFromMarkup(6000, 20)).toBe(7200);
  });

  it('keeps today\'s price while it still earns the usual markup, and raises it otherwise', () => {
    expect(suggestSellChoice({ currentPrice: null, cost: 6000, defaultMarkupPct: 20 })).toEqual({ choice: 'invoice', reason: 'no-price' });
    expect(suggestSellChoice({ currentPrice: 5500, cost: 6000, defaultMarkupPct: 20 })).toEqual({ choice: 'invoice', reason: 'below-cost' });
    expect(suggestSellChoice({ currentPrice: 6600, cost: 6000, defaultMarkupPct: 20 })).toEqual({ choice: 'invoice', reason: 'low-margin' });
    expect(suggestSellChoice({ currentPrice: 7200, cost: 6000, defaultMarkupPct: 20 })).toEqual({ choice: 'product', reason: 'margin-ok' });
    // A cheaper invoice does not lower the price on its own.
    expect(suggestSellChoice({ currentPrice: 9000, cost: 6000, defaultMarkupPct: 20 }).choice).toBe('product');
  });

  it('keeps the pack count when the smallest unit changes meaning, the unit count otherwise', () => {
    const boxOnly = { parentUnit: 'Box', childUnit: '', convFactor: 1 };
    expect(suggestRescale(boxOnly, box10)).toBe('keep_packs');                      // strips added: stock was boxes
    expect(suggestRescale(box10, boxOnly)).toBe('keep_packs');                      // strips removed
    expect(suggestRescale(box10, { ...box10, convFactor: 3 })).toBe('keep_units'); // same strips, pack size corrected
    expect(suggestRescale(box10, { parentUnit: 'Box', childUnit: 'Tablet', convFactor: 30 })).toBe('keep_packs');
    expect(stockAfter(5, boxOnly, box10, 'keep_packs')).toBe(50);
    expect(stockAfter(45, box10, { ...box10, convFactor: 3 }, 'keep_units')).toBe(45);
  });

  it('restates today\'s prices in new units', () => {
    const boxOnly = { parentUnit: 'Box', childUnit: '', convFactor: 1 };
    // Packs keep their meaning: the box price stays, strips are priced from it.
    expect(priceInUnits({ base: 7500, child: null }, boxOnly, box10, 'keep_packs')).toEqual({ base: 7500, child: 750 });
    // Strips keep their meaning: a strip still sells at 750, a box of 3 at 2,250.
    expect(priceInUnits({ base: 7500, child: 750 }, box10, { ...box10, convFactor: 3 }, 'keep_units')).toEqual({ base: 2250, child: 750 });
    expect(priceInUnits({ base: 7500, child: 800 }, box10, box10, 'keep_units')).toEqual({ base: 7500, child: 800 });
    expect(priceInUnits({ base: null, child: null }, box10, { ...box10, convFactor: 3 }, 'keep_units')).toEqual({ base: null, child: null });
    expect(invoiceHasUnits({ parentUnit: 'Unit', childUnit: '', convFactor: 1 })).toBe(false);
    expect(invoiceHasUnits({ parentUnit: 'Box', childUnit: '', convFactor: 1 })).toBe(true);
  });
});

describe('a matched line, decided and worked out', () => {
  const nearest500 = BUILT_IN_ROUNDING_RULES.find(r => r.id === 'nearest-500')!;
  const nearest50 = BUILT_IN_ROUNDING_RULES.find(r => r.id === 'nearest-50')!;
  const rules: PriceRules = { markupPct: 20, packRule: null, childRule: null };
  const now: ProductNow = { units: box10, stockBase: 45, price: 7500, priceChild: 750, lastCostParent: 6000 };
  const line = (patch: Partial<InvoiceLine> = {}): InvoiceLine => ({ parentUnit: 'Box', childUnit: 'Strip', convFactor: 10, quantity: 5, cost: 6000, ...patch });

  it('keeps today\'s price while the margin holds, in the product\'s units', () => {
    const pick = pickForExisting(7, line(), now, rules);
    expect(pick).toMatchObject({ productId: 7, parentUnit: 'Box', childUnit: 'Strip', convFactor: 10, countsIn: 'parent', priceSource: 'product', childSource: 'product' });
    const r = evaluatePick(line(), pick, now, rules);
    expect(r).toMatchObject({ quantity: 5, costPerParent: 6000, sellPrice: 7500, sellPriceChild: 750, markup: 25, unitsChange: false, belowCost: false });
  });

  it('reads an invoice that counts strips, and raises a price that fell under the markup', () => {
    // 30 strips at 680 = 3 boxes at 6,800; today's 7,500 is only 10% over that.
    const l = line({ parentUnit: 'Strip', childUnit: '', convFactor: 1, quantity: 30, cost: 680 });
    const pick = pickForExisting(7, l, now, rules);
    expect(pick).toMatchObject({ countsIn: 'child', countsInReason: 'unit-name', priceSource: 'invoice', sellReason: 'low-margin' });
    const r = evaluatePick(l, pick, now, { ...rules, packRule: nearest500, childRule: nearest50 });
    expect(r.quantity).toBe(3);
    expect(r.costPerParent).toBe(6800);
    expect(r.sellPrice).toBe(8000);        // 8,160 → nearest 500
    expect(r.sellPriceChild).toBe(800);    // 800 → nearest 50, above a strip's 680
  });

  it('never rounds under the cost, and follows a line\'s own markup', () => {
    const pick = { ...pickForExisting(7, line({ cost: 7100 }), now, rules), priceSource: 'markup' as const, lineMarkup: 2 };
    // 7,242 rounds down to 7,000 under a cost of 7,100: the next ending is used.
    expect(evaluatePick(line({ cost: 7100 }), pick, now, { ...rules, packRule: nearest500 }).sellPrice).toBe(7500);
    const typed = { ...pick, priceSource: 'custom' as const, sellPrice: 6900 };
    const r = evaluatePick(line({ cost: 7100 }), typed, now, { ...rules, packRule: nearest500 });
    expect(r).toMatchObject({ sellPrice: 6900, belowCost: true });
  });

  it('works out a units change: stock kept, prices restated', () => {
    const pick = { ...pickForExisting(7, line({ convFactor: 3 }), now, rules), convFactor: 3, rescale: 'keep_units' as const };
    const r = evaluatePick(line({ convFactor: 3, quantity: 2, cost: 1800 }), pick, now, rules);
    expect(r).toMatchObject({ unitsChange: true, stockAfter: 45, quantity: 2, costPerParent: 1800 });
    expect(r.today).toEqual({ base: 2250, child: 750 });
  });

  it('reads an invoice box of another size through its strips', () => {
    // The invoice's box holds 10 strips; the product's holds 3. Five invoice boxes are 50 strips.
    const l = line({ quantity: 5, cost: 19000 });
    const box3 = { units: { parentUnit: 'box', childUnit: 'strip', convFactor: 3 }, stockBase: 12, price: 7500, priceChild: 2500, lastCostParent: 6000 };
    const pick = pickForExisting(9, l, box3, rules);
    expect(pick).toMatchObject({ countsIn: 'pack', countsInReason: 'pack-size', convFactor: 3, priceSource: 'product' });
    const r = evaluatePick(l, pick, box3, rules);
    expect(r.quantity * 3).toBeCloseTo(50, 5);
    expect(r).toMatchObject({ costPerParent: 5700, sellPrice: 7500, unitsChange: false });
    expect(r.readings.map(o => o.countsIn)).toEqual(['parent', 'child', 'pack']);
    // Taking the invoice's pack size instead: the box is the invoice's, read as it is.
    const r10 = evaluatePick(l, { ...pick, convFactor: 10 }, box3, rules);
    expect(r10).toMatchObject({ quantity: 5, costPerParent: 19000, unitsChange: true });
    // A product kept in strips: each invoice box is 10 of them.
    const strips = { units: { parentUnit: 'Strip', childUnit: '', convFactor: 1 }, stockBase: 0, price: null, priceChild: null, lastCostParent: null };
    expect(evaluatePick(l, pickForExisting(9, l, strips, rules), strips, rules)).toMatchObject({ quantity: 50, costPerParent: 1900 });
  });

  it('treats a small unit with one per pack as no small unit', () => {
    expect(unitsDiffer({ parentUnit: 'Bottle', childUnit: 'Strip', convFactor: 1 }, { parentUnit: 'Bottle', childUnit: '', convFactor: 1 })).toBe(false);
  });

  it('starts a new product from the invoice, keeping prices that were typed', () => {
    const l = line();
    expect(pickForNew(l, { sellPrice: 7200, sellPriceChild: 720, importMarkupPct: 20 })).toMatchObject({ priceSource: 'invoice', childSource: 'auto', productId: null });
    const typed = pickForNew(l, { sellPrice: 9000, sellPriceChild: 950, importMarkupPct: 20 });
    expect(typed).toMatchObject({ priceSource: 'custom', childSource: 'custom' });
    expect(evaluatePick(l, typed, null, rules)).toMatchObject({ sellPrice: 9000, sellPriceChild: 950, unitsChange: false, stockAfter: null });
    expect(lineBasis(l)).not.toBe(lineBasis({ ...l, quantity: 6 }));
  });
});

describe('a line restated in the product\'s units', () => {
  const box3 = { parentUnit: 'Box', childUnit: 'Strip', convFactor: 3 };
  const line = { quantity: 2, cost: 10000, sellPrice: 12000, sellPriceChild: 1300 };

  it('stays as it is in the same units, however they are spelled', () => {
    expect(restateLine(line, box10, box10)).toEqual(line);
    expect(restateLine(line, { parentUnit: 'boxes', childUnit: 'strips', convFactor: 10 }, box10)).toEqual(line);
  });

  it('goes through the small unit when the packs differ', () => {
    // 20 strips in boxes of 3; a strip costs and sells for the same as before.
    expect(restateLine(line, box10, box3)).toEqual({ quantity: 6.666667, cost: 3000, sellPrice: 3600, sellPriceChild: 1300 });
    // The product is the strip itself.
    expect(restateLine(line, box10, { parentUnit: 'Strip', childUnit: '', convFactor: 1 })).toEqual({ quantity: 20, cost: 1000, sellPrice: 1200, sellPriceChild: 0 });
  });

  it('turns single strips into packs', () => {
    expect(restateLine({ quantity: 6, cost: 1000, sellPrice: 1200, sellPriceChild: 0 }, { parentUnit: 'Strip', childUnit: '', convFactor: 1 }, box3))
      .toEqual({ quantity: 2, cost: 3000, sellPrice: 3600, sellPriceChild: 1200 });
  });

  it('takes units with nothing in common one for one, without their small-unit price', () => {
    expect(restateLine(line, { parentUnit: 'Unit', childUnit: '', convFactor: 1 }, box3)).toEqual({ ...line, sellPriceChild: 0 });
    expect(restateLine(line, box10, { parentUnit: 'Box', childUnit: 'Tablet', convFactor: 100 })).toEqual({ ...line, sellPriceChild: 0 });
  });
});

describe('finding the product an invoice line is', () => {
  const products = [
    { id: 1, name: 'Panadol', barcode: null },
    { id: 2, name: 'Panadol Extra', barcode: '622100' },
    { id: 3, name: 'Panadol Extra Night', barcode: '' },
    { id: 4, name: 'Zinc', barcode: '622400' },
  ];
  const { exact, closest } = productFinder(products);

  it('goes by barcode first, like the server', () => {
    expect(exact({ name: 'Panadol', barcode: ' 622400 ' })?.id).toBe(4);
    expect(closest({ name: 'Something else', barcode: '622100' })?.id).toBe(2);
  });

  it('then by name, whatever the case and spaces', () => {
    expect(exact({ name: '  panadol   EXTRA ' })?.id).toBe(2);
    expect(exact({ name: 'Panadol Extra 500' })).toBeUndefined();
    expect(exact({ name: '', barcode: '' })).toBeUndefined(); // products without a barcode are not "the same"
  });

  it('then takes the closest of the names that contain one another, not the first', () => {
    expect(closest({ name: 'Panadol Extra 500mg' })?.id).toBe(2);
    expect(closest({ name: 'Panadol 500' })?.id).toBe(1);
    expect(closest({ name: 'Extra Night' })?.id).toBe(3);
    expect(closest({ name: 'Zinc syrup' })?.id).toBe(4);
    expect(closest({ name: 'Cataflam' })).toBeUndefined();
    expect(closest({ name: ' ' })).toBeUndefined();
  });

  it('but first one that is only written in another way', () => {
    const amox = productFinder([{ id: 1, name: 'Amoxicillin' }, { id: 2, name: 'Amoxicillin 500mg Capsules Hikma' }, { id: 3, name: 'Amoxicillin 500mg Capsules Hikma Forte' }]);
    expect(amox.closest({ name: 'Amoxicilin 500 mg caps Hikma' })?.id).toBe(2);
    expect(amox.likely('AMOXICILLIN 500 MG CAPS HIKMA')).toEqual([{ product: expect.objectContaining({ id: 2 }), reason: 'short' }]);
  });

  it('also by the names and barcodes of products that were merged into it', () => {
    const merged = productFinder([{ id: 1, name: 'Panadol Extra', barcode: '1', other_names: 'Panadol-Xtra 24s\n622999' }, { id: 2, name: 'Zinc' }]);
    expect(merged.exact({ name: 'panadol-xtra 24S' })?.id).toBe(1);
    expect(merged.exact({ name: 'Zinc', barcode: '622999' })?.id).toBe(1);
    expect(merged.likely('Panadol Xtra 24 s').map(({ product }) => product.id)).toEqual([1]); // once, although two names fit
  });
});

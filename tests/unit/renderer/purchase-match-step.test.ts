import type { Product, PurchaseMatchContext } from '@/api/types';
import { matchLine, newLine, type ImportItem, type MatchedItem } from '@/components/purchases/lines';
import {
  applyPrices, applyUnits, contextFromProduct, decide, decidedLine, matchLines, matchNewLines, pickWithUnits, productsToChoose, summarize, unknownProducts,
  withDecisions, type KnownProducts, type MatchRules,
} from '@/components/purchases/match';

const product = (id: number, name: string, more: Partial<Product> = {}) => ({ id, name, parent_unit: 'Box', child_unit: 'Strip', conversion_factor: 10, ...more }) as Product;
const products = [product(1, 'Zinc Forte', { barcode: '622', category_name: 'Minerals' }), product(2, 'Panadol', { generic_name: 'Paracetamol' }), product(3, 'Panadol Extra')];

const today = (id: number, more: Partial<PurchaseMatchContext> = {}): PurchaseMatchContext => ({
  product_id: id, parent_unit: 'Box', child_unit: 'Strip', conversion_factor: 10, stock_base: 40, price: 1500, price_child: 150, price_source: 'current',
  last_cost_parent: 1000, last_cost_date: '2026-12-01', last_cost_supplier: 'Khartoum Medical', ...more,
});
const known: KnownProducts = { 1: today(1), 2: today(2), 3: today(3) };
const rules: MatchRules = { markupPct: 20, packRule: null, childRule: null, importMarkupPct: 20 };

const box = (values: Partial<ImportItem> = {}) => newLine({ name: 'Zinc Forte', parentUnit: 'Box', childUnit: 'Strip', convFactor: 10, quantity: 2, costPerParent: 1000, sellPrice: 1200, sellPriceChild: 120, ...values });
const decided = (line: MatchedItem) => withDecisions([line], known, rules)[0];

describe('which product a line is', () => {
  it('goes by barcode or name, and otherwise the line is a new product', () => {
    const [byCode, byName, fresh] = matchLines([box({ name: 'ZN FRT', barcode: '622' }), box({ name: 'panadol  extra 500' }), box({ name: 'Something else' })], [], products);
    expect([byCode.matchedProductId, byName.matchedProductId, fresh.matchType]).toEqual([1, 3, 'new']);
  });

  it('stays as chosen by hand, with what was decided, when the review is done again', () => {
    const line = box({ name: 'Panadol' });
    const chosen = { ...matchLine(line, products[0]), pick: { ...decided(matchLine(line, products[0])).pick!, priceSource: 'custom' as const, sellPrice: 1700 } };
    const [again] = matchLines([{ ...line, quantity: 5 }], [chosen], products);
    expect(again).toMatchObject({ matchedProductId: 1, quantity: 5, pick: { priceSource: 'custom', sellPrice: 1700 } });
    const asNew = matchLine(line, undefined);
    expect(matchLines([line], [asNew], products)[0].matchType).toBe('new'); // although a product has this name
  });

  it('is looked for again after the line got another name, or its product is gone', () => {
    const line = box();
    const before = matchLine(line, products[0]);
    expect(matchLines([{ ...line, name: 'Panadol' }], [before], products)[0].matchedProductId).toBe(2);
    expect(matchLines([line], [before], products.slice(1))[0]).toMatchObject({ matchType: 'new', matchedProductId: null });
  });

  it('keeps the category chosen for a new product, unless the review gave it another one since', () => {
    const line = box({ name: 'New', categoryName: 'Vitamins' });
    const chosen = { ...matchLine(line, undefined), categoryName: 'Syrups' };
    expect(matchLines([line], [chosen], products)[0].categoryName).toBe('Syrups');
    expect(matchLines([{ ...line, categoryName: 'Drops' }], [chosen], products)[0].categoryName).toBe('Drops');
    expect(matchLines([{ ...line, categoryName: '' }], [chosen], products)[0].categoryName).toBe('');
  });

  it('finds a product that was added meanwhile', () => {
    const [existing, fresh, other] = [matchLine(box(), products[0]), matchLine(box({ name: 'New med' }), undefined), matchLine(box({ name: 'Other' }), undefined)];
    const next = matchNewLines([existing, fresh, other], [...products, product(9, 'New med')]);
    expect(next[0]).toBe(existing);
    expect(next[1]).toMatchObject({ matchType: 'existing', matchedProductId: 9 });
    expect(next[2]).toBe(other);
  });

  it('can be searched by name, generic name or barcode', () => {
    const names = (text: string, limit = 15) => productsToChoose(products, text, limit).map(p => p.name);
    expect(names(' PANADOL ')).toEqual(['Panadol', 'Panadol Extra']);
    expect(names('paraceta')).toEqual(['Panadol']);
    expect(names('622')).toEqual(['Zinc Forte']);
    expect(names('', 2)).toEqual(['Zinc Forte', 'Panadol']);
    expect(names('nothing like it')).toEqual([]);
  });
});

describe('what is decided about a line', () => {
  it('waits for the product, and is ready at once for a new one', () => {
    expect(decide(matchLine(box(), products[0]), undefined, rules)).toBeNull();
    expect(decide(matchLine(box(), undefined), undefined, rules)).toMatchObject({ now: null, result: { quantity: 2, costPerParent: 1000, sellPrice: 1200 } });
    expect(unknownProducts([matchLine(box(), products[0]), matchLine(box(), products[0]), matchLine(box(), products[1])], { 2: today(2) })).toEqual([1]);
  });

  it('starts again for another product, or after the invoice line changed', () => {
    const line = decided(matchLine(box(), products[0]));
    const mine = { ...line, pick: { ...line.pick!, priceSource: 'custom' as const, sellPrice: 1700 } };
    expect(decide(mine, known[1], rules)!.result.sellPrice).toBe(1700);
    expect(decide({ ...mine, matchedProductId: 2 }, known[2], rules)!.result.sellPrice).toBe(1500);
    expect(decide({ ...mine, quantity: 3 }, known[1], rules)!.result.sellPrice).toBe(1500);
  });

  it('works out an emptied price from the cost', () => {
    const line = decided(matchLine(box(), products[0]));
    const emptied = { ...line, pick: { ...line.pick!, priceSource: 'custom' as const, sellPrice: 0, childSource: 'auto' as const } };
    expect(decidedLine(emptied, known, rules).line).toMatchObject({ sellPrice: 1200, sellPriceChild: 0 });
  });

  it('is filled in once, and leaves the list alone after that', () => {
    const lines = withDecisions([matchLine(box(), products[0])], known, rules);
    expect(lines[0].pick).toBeDefined();
    expect(withDecisions(lines, known, rules)).toBe(lines);
    expect(withDecisions([matchLine(box(), products[0])], {}, rules)[0].pick).toBeUndefined();
  });

  it('works from the product list when the lookup fails', () => {
    const c = contextFromProduct(product(4, 'X', { selling_price: 900, selling_price_child: 0, total_stock_base: 7 }));
    expect(c).toMatchObject({ product_id: 4, stock_base: 7, price: 900, price_child: null, last_cost_parent: null });
  });
});

describe('the units a line is received in', () => {
  const invoiceIn6 = matchLine(box({ convFactor: 6 }), products[0]);

  it('decide how the invoice is read and what stock keeps, unless that was set by hand', () => {
    const { pick } = decide(invoiceIn6, known[1], rules)!;
    expect(pick).toMatchObject({ convFactor: 10, countsIn: 'pack' });
    expect(pickWithUnits(pick, { convFactor: 6 }, invoiceIn6, known[1])).toMatchObject({ convFactor: 6, countsIn: 'parent', rescale: 'keep_units' });
    expect(pickWithUnits(pick, { childUnit: '', convFactor: 1 }, invoiceIn6, known[1])).toMatchObject({ rescale: 'keep_packs' });
    const byHand = { ...pick, countsIn: 'child' as const, countsInReason: 'user' as const, rescale: 'keep_packs' as const, rescaleByUser: true };
    expect(pickWithUnits(byHand, { convFactor: 6 }, invoiceIn6, known[1])).toMatchObject({ countsIn: 'child', rescale: 'keep_packs' });
  });

  it('can be set for all lines, where the invoice gives any', () => {
    const noUnits = matchLine(box({ name: 'Panadol', parentUnit: 'Unit', childUnit: '', convFactor: 1 }), products[1]);
    const { lines, skipped } = applyUnits('invoice', [invoiceIn6, noUnits], known, rules);
    expect(lines.map(l => l.pick?.convFactor)).toEqual([6, undefined]);
    expect(skipped).toBe(1);
    expect(applyUnits('product', lines, known, rules).lines[0].pick).toMatchObject({ convFactor: 10, childUnit: 'Strip' });
  });

  it('are sent along when the product takes them on', () => {
    const line = applyUnits('invoice', [invoiceIn6], known, rules).lines[0];
    expect(decidedLine(line, known, rules)).toMatchObject({
      line: { convFactor: 6, quantity: 2, costPerParent: 1000 },
      product_units: { parent_unit: 'Box', child_unit: 'Strip', conversion_factor: 6, rescale_stock: 'keep_units' },
    });
    const kept = decidedLine(invoiceIn6, known, rules);
    expect(kept.product_units).toBeUndefined();
    expect(kept.line).toMatchObject({ convFactor: 10, quantity: 1.2, costPerParent: 1666.667 });
  });
});

describe('selling prices of all lines', () => {
  const cheap = matchLine(box({ costPerParent: 2000 }), products[0]); // today's 1,500 is under this cost
  const usual = matchLine(box({ name: 'Panadol' }), products[1]);
  const fresh = matchLine(box({ name: 'New med', costPerParent: 500, sellPrice: 777 }), undefined);
  const prices = (which: 'smart' | 'product' | 'invoice') => applyPrices(which, [cheap, usual, fresh], known, rules).map(l => decidedLine(l, known, rules).line.sellPrice);

  it('are today\'s, new ones from the cost, or whichever fits', () => {
    expect(prices('product')).toEqual([1500, 1500, 777]);
    expect(prices('invoice')).toEqual([2400, 1200, 600]);
    expect(prices('smart')).toEqual([2400, 1500, 777]);
  });

  it('are summed up, without the lines parked for later', () => {
    const lines = applyPrices('product', [cheap, usual, fresh], known, rules);
    expect(summarize(lines, known, rules, new Set())).toMatchObject({ existing: 2, created: 1, kept: 2, raised: 0, underCost: 1 });
    expect(summarize(lines, known, rules, new Set([cheap._key]))).toMatchObject({ existing: 2, kept: 1, underCost: 0 });
    expect(summarize(applyPrices('invoice', lines, known, rules), known, rules, new Set())).toMatchObject({ raised: 1, lowered: 1, kept: 0 });
  });
});

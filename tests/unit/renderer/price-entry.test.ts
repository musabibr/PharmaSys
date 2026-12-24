/** Cost and prices while goods are typed in: batch form, product form and quick entry. */
import { priceColumns } from '@core/common/batch-prices';
import {
  priceInput, priceReach, typedPricesOf, typePrice, workOutPrices, type PriceField, type PriceRules, type TypedPrices,
} from '@/components/inventory/price-entry';

const box3: PriceRules = { packSize: 3, markup: 20 };
/** Types one amount after the other and returns what the form shows. */
function type(rules: PriceRules, amounts: Array<[PriceField, number]>, { from = {}, linked = false }: { from?: TypedPrices; linked?: boolean } = {}) {
  const typed = amounts.reduce((now, [field, amount]) => typePrice(now, field, amount, rules.packSize, linked), from);
  const { cost, price, unitCost, unitPrice } = workOutPrices(typed, rules);
  return [cost, price, unitCost, unitPrice];
}

describe('what follows from what', () => {
  it('works everything out from the cost', () => {
    expect(type(box3, [['cost', 1000]])).toEqual([1000, 1200, 333.333, 400]);
    expect(type({ packSize: 1, markup: 15 }, [['cost', 12.5]])).toEqual([12.5, 14, 0, 0]);
    expect(type(box3, [])).toEqual([0, 0, 0, 0]);
  });

  it('leaves alone what was typed', () => {
    expect(type(box3, [['price', 1500], ['cost', 1000]])).toEqual([1000, 1500, 333.333, 500]);
    expect(type(box3, [['unitPrice', 550], ['cost', 1000], ['price', 1500]])).toEqual([1000, 1500, 333.333, 550]);
    expect(type(box3, [['unitCost', 340], ['cost', 1000]])).toEqual([1000, 1200, 340, 400]);
  });

  it('lets a field be emptied to type something else', () => {
    expect(type(box3, [['cost', 1000], ['price', 0]])).toEqual([1000, 0, 333.333, 0]);
  });

  it('follows a pack size that is entered later', () => {
    const typed = typePrice({}, 'cost', 1000, 1);
    expect(workOutPrices(typed, { packSize: 10, markup: 20 })).toEqual({ cost: 1000, price: 1200, unitCost: 100, unitPrice: 120 });
  });
});

describe('a product that is sold already', () => {
  const now = { pack: 1500, unit: 520 };

  it('keeps its prices while they earn the usual markup', () => {
    expect(type({ ...box3, now }, [])).toEqual([0, 1500, 0, 520]);
    expect(type({ ...box3, now }, [['cost', 1100]])).toEqual([1100, 1500, 366.666, 520]);
  });

  it('is suggested a higher price when they would earn less', () => {
    expect(type({ ...box3, now }, [['cost', 1400]])).toEqual([1400, 1680, 466.666, 560]);
  });

  it('gives small units their share of a price that is typed', () => {
    expect(type({ ...box3, now }, [['cost', 1100], ['price', 1800]])).toEqual([1100, 1800, 366.666, 600]);
  });
});

describe('linked prices', () => {
  it('set each other', () => {
    expect(type(box3, [['cost', 1000], ['unitPrice', 550]], { linked: true })).toEqual([1000, 1650, 333.333, 550]);
    expect(type(box3, [['unitPrice', 550], ['price', 1800]], { linked: true })).toEqual([0, 1800, 0, 600]);
  });

  it('keep the price of the pack while the other one is emptied to be typed again', () => {
    const emptied = typePrice({ cost: 1000, price: 1500 }, 'unitPrice', 0, 3, true);
    expect(workOutPrices(emptied, box3)).toMatchObject({ price: 1500, unitPrice: 0 });
    expect(workOutPrices(typePrice(emptied, 'unitPrice', 6, 3, true), box3)).toMatchObject({ price: 18, unitPrice: 6 });
  });
});

describe('prices in force already', () => {
  const batch = (cost: number, price: number, unit?: number) => priceColumns({ cost, price, pricePerUnit: unit }, 3);
  const open = (b: ReturnType<typeof batch>) => typedPricesOf(b, 3);

  it('are shown as they are', () => {
    expect(type(box3, [], { from: open(batch(1000, 1500, 550)) })).toEqual([1000, 1500, 333.333, 550]);
  });

  it('a corrected cost also corrects the cost of a small unit, and leaves the prices', () => {
    expect(type(box3, [['cost', 1200]], { from: open(batch(1000, 1500, 550)) })).toEqual([1200, 1500, 400, 550]);
  });

  it('also when an older version stored that cost in whole pounds', () => {
    const old = { ...batch(1000, 1500), cost_per_child: 333, cost_per_child_override: 333 };
    expect(type(box3, [['cost', 1200]], { from: open(old) })).toEqual([1200, 1500, 400, 500]);
  });

  it('a new price for the pack leaves a small-unit price of its own alone, and no other', () => {
    expect(type(box3, [['price', 1800]], { from: open(batch(1000, 1500, 550)) })).toEqual([1000, 1800, 333.333, 550]);
    expect(type(box3, [['price', 1800]], { from: open(batch(1000, 1500)) })).toEqual([1000, 1800, 333.333, 600]);
  });

  it('a price that is missing is suggested', () => {
    expect(type(box3, [['cost', 1000]], { from: open(batch(0, 0)) })).toEqual([1000, 1200, 333.333, 400]);
  });
});

describe('priceInput', () => {
  it('sends what the form shows, and nothing about small units for a pack without them', () => {
    expect(priceInput(workOutPrices({ cost: 1000 }, box3), 3))
      .toEqual({ cost_per_parent: 1000, selling_price_parent: 1200, cost_per_child: 333.333, selling_price_child: 400 });
    expect(priceInput(workOutPrices({ cost: 1000 }, { packSize: 1, markup: 20 }), 1)).toEqual({ cost_per_parent: 1000, selling_price_parent: 1200 });
  });
});

describe('priceReach', () => {
  const batches = [
    { id: 1, status: 'active', quantity_base: 5, price_manually_set_at: null },
    { id: 2, status: 'active', quantity_base: 5, price_manually_set_at: '2026-12-01 10:00:00' },
    { id: 3, status: 'sold_out', quantity_base: 0, price_manually_set_at: null },
    { id: 4, status: 'active', quantity_base: 5, price_manually_set_at: null },
  ];

  it('a new batch sets the price of the stock, except where it was set by hand', () => {
    expect(priceReach(batches)).toEqual({ following: 2, own: 1 });
  });

  it('so does the latest delivery when it is edited, but no older one', () => {
    expect(priceReach(batches, 4)).toEqual({ following: 1, own: 1 });
    expect(priceReach(batches, 1)).toEqual({ following: 0, own: 1 });
  });
});

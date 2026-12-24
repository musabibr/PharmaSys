import {
  baseUnitCost, baseUnitPrice, editedPrices, hasOwnUnitCost, hasOwnUnitPrice, packPrice, priceColumns, priceFromMarkup, stockCost,
  unitCost, unitPrice, type BatchPrices,
} from '@core/common/batch-prices';

describe('priceFromMarkup', () => {
  it.each([[6000, 20, 7200], [1150, 15, 1323], [833.9, 20, 1001], [0.5, 20, 1], [1000, 0, 1000], [1000, -10, 900]])(
    'a cost of %d and %d %% make %d', (cost, percent, price) => expect(priceFromMarkup(cost, percent)).toBe(price));
});

describe('priceColumns', () => {
  it('works out the small unit when it is not given', () => {
    const prices = priceColumns({ cost: 1000, price: 1501 }, 3);
    expect([packPrice(prices), unitPrice(prices), unitCost(prices)]).toEqual([1501, 500, 333.333]);
  });

  it('keeps a small-unit price that is given, next to the calculated one', () => {
    const prices = priceColumns({ cost: 1000, price: 1500, pricePerUnit: 600, costPerUnit: 340 }, 3);
    expect(prices).toMatchObject({ selling_price_child: 500, selling_price_child_override: 600, cost_per_child: 333.333, cost_per_child_override: 340 });
    expect([unitPrice(prices), unitCost(prices)]).toEqual([600, 340]);
  });
});

describe('a base unit', () => {
  const box3 = priceColumns({ cost: 1000, price: 1501 }, 3);
  const bottle = priceColumns({ cost: 12.5, price: 20 }, 1);

  it('is a small unit, or the pack when it is not sold in parts', () => {
    expect([baseUnitCost(box3, 3), baseUnitPrice(box3, 3)]).toEqual([333.333, 500]);
    expect([baseUnitCost(bottle, 1), baseUnitPrice(bottle, 1)]).toEqual([12.5, 20]);
    expect(stockCost({ ...bottle, quantity_base: 4 }, 1)).toBe(50);
  });

  it('costs its share of the pack when nothing is stored for it', () => {
    const empty = { cost_per_parent: 1000, cost_per_child: null, cost_per_child_override: 0, selling_price_parent: 1501 };
    expect([baseUnitCost(empty, 3), baseUnitPrice(empty, 3)]).toEqual([333.333, 500]);
  });

  it('has a cost or price of its own only when that differs from its share', () => {
    expect([hasOwnUnitCost(box3, 3), hasOwnUnitPrice(box3, 3), hasOwnUnitCost(bottle, 1), hasOwnUnitPrice(bottle, 1)]).toEqual([false, false, false, false]);
    const own = priceColumns({ cost: 1000, costPerUnit: 340, price: 1500, pricePerUnit: 550 }, 3);
    expect([hasOwnUnitCost(own, 3), hasOwnUnitPrice(own, 3)]).toEqual([true, true]);
    expect(hasOwnUnitCost({ cost_per_parent: 1000, cost_per_child: 333, cost_per_child_override: 333 }, 3)).toBe(false);
  });
});

describe('editedPrices', () => {
  const batch: BatchPrices = priceColumns({ cost: 1000, price: 1500, pricePerUnit: 550 }, 3);
  /** What the batch form sends: all its fields, changed or not. */
  const form = (change: object) => ({
    cost_per_parent: 1000, selling_price_parent: 1500, selling_price_parent_override: 1500,
    cost_per_child_override: 333.333, selling_price_child_override: 550, ...change,
  });
  const written = (columns: object) => Object.fromEntries(Object.entries(columns).filter(([, value]) => value !== undefined));

  it('writes nothing when the form sends back what it was given', () => {
    const { columns, newPrice } = editedPrices(batch, form({}), 3);
    expect([written(columns), newPrice]).toEqual([{}, false]);
  });

  it('nor when the price in force was in the other column', () => {
    const repriced = { ...batch, selling_price_parent_override: 0, selling_price_child_override: 0 };
    const { columns, newPrice } = editedPrices(repriced, form({ selling_price_child_override: 500 }), 3);
    expect([written(columns), newPrice]).toEqual([{}, false]);
  });

  it('takes an empty price as not changed', () => {
    const unpriced = priceColumns({ cost: 1000, price: 0 }, 3);
    const sent = { selling_price_parent: null, selling_price_parent_override: null, selling_price_child_override: 0 };
    expect(editedPrices(unpriced, sent, 3).newPrice).toBe(false);
  });

  it('a new cost leaves the prices alone', () => {
    const { columns, newPrice } = editedPrices(batch, { cost_per_parent: 1200 }, 3);
    expect([written(columns), newPrice]).toEqual([{ cost_per_parent: 1200, cost_per_child: 400, cost_per_child_override: 400 }, false]);
  });

  it('a new pack price alone gives the small unit its share', () => {
    const { columns, newPrice } = editedPrices(batch, { selling_price_parent: 1800 }, 3);
    expect([written(columns), newPrice]).toEqual([{
      selling_price_parent: 1800, selling_price_parent_override: 1800, selling_price_child: 600, selling_price_child_override: 600,
    }, true]);
  });

  it('an emptied small-unit price goes back to its share of the pack', () => {
    const { columns, newPrice } = editedPrices(batch, form({ selling_price_child_override: 0 }), 3);
    expect([columns.selling_price_child_override, newPrice]).toEqual([500, true]);
  });

  it('fills in a small-unit price that is missing, which is not a new price', () => {
    const old = { ...batch, selling_price_child: null, selling_price_child_override: 0 };
    const { columns, newPrice } = editedPrices(old, form({ selling_price_child_override: 0 }), 3);
    expect([columns.selling_price_child_override, newPrice]).toEqual([500, false]);
  });

  it('small units do not matter to a product without them', () => {
    const single = { ...priceColumns({ cost: 1000, price: 1500 }, 1), selling_price_child: 0, selling_price_child_override: 0 };
    expect(editedPrices(single, { selling_price_parent: 1500 }, 1).newPrice).toBe(false);
  });
});

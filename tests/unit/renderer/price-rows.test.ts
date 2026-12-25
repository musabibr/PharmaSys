import { asBefore, filled, isChanged, refreshed, rowsFrom, toSave, withPack } from '@/components/inventory/price-rows';

const preview = (over = {}) => ({
  product_id: 1, product_name: 'Panadol', category_name: null, conversion_factor: 3, basis_cost: 800,
  current_sell: 1000, current_sell_child: 350, new_sell_parent: 0, new_sell_child: 0, change_pct: 0, ...over,
});
const rows = (...overs: object[]) => rowsFrom(overs.map((o, i) => preview({ product_id: i + 1, ...o })), []);

it('sends only what was changed, with the price that was shown', () => {
  const [a, b, c] = rows({}, {}, { conversion_factor: 1 });
  expect(toSave([a, b, c])).toEqual([]);
  expect(toSave([a, withPack(b, 1200), withPack(c, 900)])).toEqual([
    { product_id: 2, selling_price_parent: 1200, selling_price_child: 400, before: 1000 },
    { product_id: 3, selling_price_parent: 900, selling_price_child: null, before: 1000 },
  ]);
  expect(toSave([{ ...a, newSellChild: 340 }])).toEqual([{ product_id: 1, selling_price_parent: 1000, selling_price_child: 340, before: 1000 }]);
});

it('leaves a price alone that was emptied, or typed back', () => {
  const [a] = rows({});
  expect(isChanged(withPack(a, 0))).toBe(false);
  expect(isChanged(withPack(withPack(a, 1200), 1000))).toBe(false); // with its own strip price of 350
  expect(asBefore(withPack(a, 1200))).toEqual(a);
});

it('fills in from the cost or the price, and rounds', () => {
  const [a, free] = rows({}, { basis_cost: 0 });
  expect(filled(a, { basis: 'cost', percent: 20, rounding: 100 })).toMatchObject({ newSell: 1000 }); // 960
  expect(filled(a, { basis: 'price', percent: 12.5, rounding: 50 })).toMatchObject({ newSell: 1150, newSellChild: 383 }); // 1125
  expect(isChanged(filled(free, { basis: 'cost', percent: 20, rounding: 100 }))).toBe(false); // nobody knows what it cost
});

it('keeps what was typed when others change prices, and says which ones', () => {
  const [mine, same, other] = rows({}, {}, {});
  const fresh = rows({ current_sell: 1500 }, { current_sell: 1200 }, { current_sell: 1500 });
  const [a, b, c] = refreshed([withPack(mine, 1100), withPack(same, 1200), other], fresh);
  expect(a).toMatchObject({ sell: 1500, newSell: 1100, meanwhile: 1500 });
  expect(b).toMatchObject({ sell: 1200, newSell: 1200 });
  expect(c).toMatchObject({ sell: 1500, newSell: 1500 });
  expect([b.meanwhile, c.meanwhile]).toEqual([undefined, undefined]);
  expect(refreshed([a], [fresh[0]])[0].meanwhile).toBe(1500); // still says so after the next look
  expect(toSave([a])).toMatchObject([{ selling_price_parent: 1100, before: 1500 }]);
});

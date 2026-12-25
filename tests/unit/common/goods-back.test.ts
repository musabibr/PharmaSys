import { goodsOfSale, takeBack } from '@core/common/goods-back';

let id = 0;
/** A row as a sale saves it: one per batch the goods were taken from. */
const row = (over: object = {}) => ({
  id: ++id, product_id: 1, batch_id: 10, quantity_base: 4, unit_type: 'child' as const, line_total: 5800,
  checkout_discount_allocation: 0, conversion_factor_snapshot: 10, ...over,
});

describe('the goods of a sale that can come back', () => {
  it('are one line for a product, whatever batches it was taken from', () => {
    const goods = goodsOfSale([row(), row({ product_id: 2, batch_id: 20 }), row({ batch_id: 11, quantity_base: 6, line_total: 8700 })], {});
    expect(goods.map(({ product_id, sold, back, left, cf }) => [product_id, sold, back, left, cf])).toEqual([[1, 10, 0, 10, 1], [2, 4, 0, 4, 1]]);
  });

  it('are what is left after earlier returns', () => {
    const [goods] = goodsOfSale([row(), row({ batch_id: 11 })], { 10: 4, 11: 1 });
    expect(goods).toMatchObject({ sold: 8, back: 5, left: 3 });
  });

  it('can come back in strips if a box was sold, and in boxes only then', () => {
    expect(goodsOfSale([row({ unit_type: 'parent', quantity_base: 20 })], {})[0].cf).toBe(10);
    expect(goodsOfSale([row()], {})[0].cf).toBe(1);
  });

  it('go back to the batches in the order they were sold, or first to the one that is chosen', () => {
    const [goods] = goodsOfSale([row(), row({ batch_id: 11, quantity_base: 6, line_total: 9000 })], { 10: 1 });
    expect(takeBack(goods, 2)).toEqual({ items: [{ batch_id: 10, quantity: 2, unit_type: 'child' }], refund: 2900 });
    expect(takeBack(goods, 5).items).toEqual([{ batch_id: 10, quantity: 3, unit_type: 'child' }, { batch_id: 11, quantity: 2, unit_type: 'child' }]);
    expect(takeBack(goods, 2, 11)).toEqual({ items: [{ batch_id: 11, quantity: 2, unit_type: 'child' }], refund: 3000 });
    expect(takeBack(goods, 7, 11).items).toEqual([{ batch_id: 11, quantity: 6, unit_type: 'child' }, { batch_id: 10, quantity: 1, unit_type: 'child' }]);
    expect(takeBack(goods, 0)).toEqual({ items: [], refund: 0 });
  });

  it('are worth what was paid for them, with the discount on the whole sale', () => {
    // Two lines of the same batch: a box for 10,000 and two strips for 2,200, less 1,220 on the whole sale.
    const rows = [
      row({ unit_type: 'parent', quantity_base: 10, line_total: 10_000, checkout_discount_allocation: 1000 }),
      row({ quantity_base: 2, line_total: 2200, checkout_discount_allocation: 220 }),
    ];
    let paidBack = 0;
    for (let back = 0; back < 12; back += 3) paidBack += takeBack(goodsOfSale(rows, { 10: back })[0], 3).refund;
    expect(paidBack).toBe(12_200 - 1220);
    expect(takeBack(goodsOfSale(rows, {})[0], 12).refund).toBe(12_200 - 1220);
  });

  it('never are more than what was sold, also where old records say so', () => {
    const [goods] = goodsOfSale([row()], { 10: 9 });
    expect(goods).toMatchObject({ sold: 4, left: 0 });
  });
});

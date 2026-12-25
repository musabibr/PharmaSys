import { allOf, asUnit, baseOf, mostOf, needsWhich, notForSale, startOf, whyApart, type SoldItem } from '@/components/finance/goods-back/chosen';
import { goodsOfSale } from '@core/common/goods-back';

const item = (over: Partial<SoldItem> = {}) => ({
  id: 1, product_id: 1, batch_id: 10, quantity_base: 20, unit_type: 'parent', conversion_factor_snapshot: 10, line_total: 2000,
  batch_missing: 0, batch_status: 'active', expiry_date: '2090-01-31', product_is_active: 1, ...over,
}) as SoldItem;
const goods = (rows: SoldItem[], returned: Record<string, number> = {}) => goodsOfSale(rows, returned)[0];

describe('how much comes back', () => {
  it('starts at nothing, in the unit that was sold', () => {
    expect(startOf(goods([item()]))).toEqual({ quantity: 0, unit: 'parent' });
    expect(startOf(goods([item({ unit_type: 'child' })]))).toEqual({ quantity: 0, unit: 'child' });
    // Of the two boxes only 7 strips are left.
    expect(startOf(goods([item()], { 10: 13 }))).toEqual({ quantity: 0, unit: 'child' });
  });

  it('can be no more than what is left', () => {
    const left17 = goods([item()], { 10: 3 });
    expect([mostOf(left17, 'parent'), mostOf(left17, 'child')]).toEqual([1, 17]);
  });

  it('is all of it with one click: in boxes if it comes out even', () => {
    expect(allOf(goods([item()]))).toEqual({ quantity: 2, unit: 'parent' });
    expect(allOf(goods([item()], { 10: 3 }))).toEqual({ quantity: 17, unit: 'child' });
    expect(allOf(goods([item({ unit_type: 'child', quantity_base: 4 })]))).toEqual({ quantity: 4, unit: 'parent' });
  });

  it('stays the same amount in the other unit, as far as that is possible', () => {
    const two = goods([item()]);
    expect(asUnit(two, { quantity: 2, unit: 'parent' }, 'child')).toEqual({ quantity: 20, unit: 'child' });
    expect(asUnit(two, { quantity: 14, unit: 'child' }, 'parent')).toEqual({ quantity: 1, unit: 'parent' });
    expect(asUnit(two, { quantity: 1, unit: 'child', batch: 10 }, 'parent')).toEqual({ quantity: 0, unit: 'parent', batch: 10 });
  });

  it('is saved in small units', () => {
    expect(baseOf(goods([item()]), { quantity: 2, unit: 'parent' })).toBe(20);
    expect(baseOf(goods([item()]), { quantity: 3, unit: 'child' })).toBe(3);
  });
});

describe('which box it is', () => {
  const rows = [item(), item({ id: 2, batch_id: 11, expiry_date: '2091-05-31' }), item({ id: 3, batch_id: 12, expiry_date: '2090-01-31' })];

  it('is asked if boxes with different dates were sold and not all come back', () => {
    expect(needsWhich(goods(rows), 10)).toEqual([{ batch: 10, expiry: '2090-01-31' }, { batch: 11, expiry: '2091-05-31' }]);
  });

  it('is not asked if it makes no difference', () => {
    expect(needsWhich(goods(rows), 0)).toEqual([]);
    expect(needsWhich(goods(rows), 60)).toEqual([]);
    expect(needsWhich(goods(rows, { 11: 20 }), 10)).toEqual([]);
    expect(needsWhich(goods([item()]), 10)).toEqual([]);
  });
});

describe('goods that must not go back on the shelf', () => {
  it.each([
    ['of a deleted batch', { batch_missing: 1, batch_status: null, expiry_date: null }, 'missing'],
    ['that have expired', { expiry_date: '2020-01-31', batch_status: 'quarantine' }, 'expired'],
    ['of a blocked batch', { batch_status: 'quarantine' }, 'blocked'],
    ['that the shop does not sell any more', { product_is_active: 0 }, 'retired'],
  ] as const)('%s', (_name, over, reason) => {
    expect(notForSale(item(over as Partial<SoldItem>))).toBe(reason);
  });

  it('are not those without a batch number', () => {
    expect(notForSale(item({ batch_number: null }))).toBeNull();
  });

  it('are only the boxes that come back, if others of the same sale are fine', () => {
    const product = goods([item({ expiry_date: '2020-01-31' }), item({ id: 2, batch_id: 11 })]);
    expect(whyApart(product, [])).toBeNull();
    expect(whyApart(product, [{ batch_id: 11 }])).toBeNull();
    expect(whyApart(product, [{ batch_id: 10 }, { batch_id: 11 }])).toBe('expired');
    expect(whyApart(goods([item({ expiry_date: '2020-01-31' })]), [])).toBe('expired');
  });
});

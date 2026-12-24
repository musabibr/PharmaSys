import {
  keyOf, neighbour, refreshCards, sameProduct, soldWhen, stillAlike, type PairCard,
} from '@/components/inventory/look-alikes';
import type { LookAlikePair, Product, ProductMerge } from '@/api/types';
import { mergedStock } from '@core/common/product-merge';
import { productFinder } from '@core/common/purchase-match';

const product = (id: number, name: string, over: Partial<Product> = {}) => ({ id, name, barcode: null, other_names: null, ...over }) as Product;

describe('the window with products that look the same', () => {
  const pair = (a: number, b: number, stock = 0) => ({
    reason: 'space', keep_id: a, count_difference: null, products: [{ id: a, on_hand: stock }, { id: b, on_hand: 0 }],
  }) as unknown as LookAlikePair;
  const merged = (kept_id: number, gone_id: number): PairCard['done'] => ({ kind: 'merged', merge: { id: 1, kept_id, gone_id } as ProductMerge });
  const keys = (cards: PairCard[]) => cards.map((card) => keyOf(card.pair) + (card.done ? ` ${card.done.kind}` : ''));

  it('shows the pairs of the server, those that follow at the end', () => {
    const first = refreshCards([], [pair(1, 2), pair(3, 4)]);
    expect(keys(first)).toEqual(['1-2', '3-4']);
    expect(keys(refreshCards(first, [pair(5, 6), pair(4, 3, 7), pair(1, 2)]))).toEqual(['1-2', '3-4', '5-6']);
    expect(refreshCards(first, [pair(4, 3, 7)])[0].pair.products[0].on_hand).toBe(7);
  });

  it('keeps what was decided in its place, and drops what is gone', () => {
    const cards: PairCard[] = [{ pair: pair(1, 2), done: merged(1, 2) }, { pair: pair(2, 3) }, { pair: pair(4, 5), done: { kind: 'different' } }, { pair: pair(6, 7) }];
    expect(keys(refreshCards(cards, [pair(6, 7)]))).toEqual(['1-2 merged', '4-5 different', '6-7']);
  });

  it('opens a pair again that the server has again, unless it was only put off', () => {
    const cards: PairCard[] = [{ pair: pair(1, 2), done: merged(1, 2) }, { pair: pair(3, 4), done: { kind: 'later' } }, { pair: pair(5, 6), done: { kind: 'later' } }];
    expect(keys(refreshCards(cards, [pair(1, 2), pair(3, 4)]))).toEqual(['1-2', '3-4 later']);
  });

  it('says when each was sold', () => {
    const when = (at: string | null) => soldWhen(at, '2027-01-01');
    expect([when(null), when('2027-01-01 09:00:00'), when('2026-12-31 23:59:00'), when('2026-12-30 10:00:00')]).toEqual(['never', 'today', 'yesterday', 'before']);
  });

  it('works out the stock of both in the units of either', () => {
    const boxOf = (conversion_factor: number, on_hand: number, child_unit = conversion_factor > 1 ? 'Strip' : '') => ({ parent_unit: 'Box', child_unit, conversion_factor, on_hand });
    const [ten, three] = [boxOf(10, 25), boxOf(3, 7)];
    expect(mergedStock([ten, three], ten)).toBe(32); // strips stay strips
    const whole = boxOf(1, 4);
    expect(mergedStock([ten, whole], ten)).toBe(65); // 4 boxes are 40 strips
    expect(mergedStock([ten, whole], whole)).toBe(7); // and 25 strips 3 boxes, rounded
  });
});

describe('typing a product that exists', () => {
  const products = [
    product(1, 'Amoxicillin 500mg Capsules Hikma', { barcode: '6251' }),
    product(2, 'Panadol Extra', { other_names: 'Panadol-Xtra\n777' }),
    product(3, 'Losartan 50mg Tablets Azal'),
  ];
  const finder = productFinder(products);
  const found = (name: string, barcode = '', others: number[] = []) => {
    const same = sameProduct(finder, { name, barcode }, others);
    return same && [same.product.id, same.reason];
  };

  it('finds it by its name, also in other spelling, and by its barcode', () => {
    expect(found('amoxicillin 500MG capsules hikma')).toEqual([1, 'same']);
    expect(found('Amoxicilin 500 mg caps Hikma')).toEqual([1, 'letter']);
    expect(found('Something new', ' 6251 ')).toEqual([1, 'barcode']);
    expect(found('Amoxicillin 250mg Capsules Hikma')).toBeNull();
    expect(found('')).toBeNull();
  });

  it('and by the names and barcodes of what was merged into it', () => {
    expect(found('panadol-xtra')).toEqual([2, 'same']);
    expect(found('Panadol Xtra')).toEqual([2, 'space']);
    expect(found('Anything', '777')).toEqual([2, 'barcode']);
  });

  it('asks only once about each, but never makes a second one with the same name', () => {
    expect(found('Amoxicilin 500 mg caps Hikma', '', [1])).toBeNull();
    expect(found('New', '6251', [1])).toBeNull();
    expect(found('Losartan 50mg Tablets Azal', '', [3])).toEqual([3, 'same']);
  });

  it('remembers those it still looks like when it is saved', () => {
    expect(stillAlike(finder, { name: 'Amoxicilin 500mg caps Hikma', barcode: '777' }, [1, 2, 3])).toEqual([1, 2]);
    expect(stillAlike(finder, { name: 'Panadol Night' }, [2])).toEqual([]);
  });

  it('knows what makes a nearly equal name another product', () => {
    const near = (name: string) => { const n = neighbour(products, name); return n && [n.product.id, n.by]; };
    expect(near('Amoxicillin 250mg Capsules Hikma')).toEqual([1, 'strength']);
    expect(near('Amoxicillin 500mg Syrup Hikma')).toEqual([1, 'form']);
    expect(near('Losartan 50mg Tablets Hikma')).toEqual([3, 'company']);
    expect(near('Zinc')).toBeNull();
    expect(near('Am')).toBeNull();
  });
});

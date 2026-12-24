import { cutIntoParts, forecast, inTwoPlaces, isBusy, partsInTurn } from '@core/common/count-parts';

const products = (category: string | null, from: number, number: number) =>
  Array.from({ length: number }, (_, i) => ({ id: from + i, category_name: category }));
const sizes = (parts: ReturnType<typeof cutIntoParts>) => parts.map((p) => [p.title, p.product_ids.length]);

describe('a full count is cut into parts', () => {
  const all = [...products('Vitamins', 1, 30), ...products(null, 100, 3), ...products('Antibiotics', 200, 101)];

  it('by category, with big ones split evenly, and what has none at the end', () => {
    expect(sizes(cutIntoParts(all, 'category', 50))).toEqual([['Antibiotics', 34], ['Antibiotics', 33], ['Antibiotics', 34], ['Vitamins', 30], [null, 3]]);
    expect(sizes(cutIntoParts(all, 'walk', 50))).toEqual(sizes(cutIntoParts(all, 'category', 50)));
  });
  it('or across the categories, in the order the products come in', () => {
    const parts = cutIntoParts(all, 'value', 50);
    expect(sizes(parts)).toEqual([[null, 45], [null, 44], [null, 45]]);
    expect(parts.flatMap((p) => p.product_ids)).toEqual(all.map((p) => p.id));
  });
  it('with every product in exactly one part, whatever the size', () => {
    for (const size of [1, 7, 25, 50, 100, 500]) {
      const ids = cutIntoParts(all, 'category', size).flatMap((p) => p.product_ids);
      expect(ids.sort((a, b) => a - b)).toEqual(all.map((p) => p.id).sort((a, b) => a - b));
      expect(Math.max(...cutIntoParts(all, 'category', size).map((p) => p.product_ids.length))).toBeLessThanOrEqual(size);
    }
    expect(cutIntoParts([], 'category', 50)).toEqual([]);
  });
});

describe('whose turn it is', () => {
  const today = '2026-12-24';
  const part = (id: number, to_count: number, counter_id: number | null = null, active_at: string | null = null) => ({ id, to_count, counter_id, active_at });

  it('goes on with the own part, then with what nobody is at', () => {
    const parts = [part(1, 0), part(2, 5), part(3, 5, 7, `${today} 09:00:00`), part(4, 5, 8, `${today} 09:00:00`), part(5, 5, 8, '2026-12-23 09:00:00')];
    const turn = (user: number) => partsInTurn(parts, user, today).map((p) => p.id);
    expect(turn(7)).toEqual([3, 2, 5]);
    expect(turn(8)).toEqual([4, 5, 2]);
    expect(turn(9)).toEqual([2, 5]);
  });
  it('and a part that was left on another day is free for everybody', () => {
    expect(isBusy(part(1, 5, 8, `${today} 00:00:00`), today)).toBe(true);
    expect(isBusy(part(1, 5, 8, '2026-12-23 23:59:59'), today)).toBe(false);
    expect(isBusy(part(1, 5), today)).toBe(false);
  });
});

describe('what was found in two places', () => {
  const first = { quantity: 50, system_quantity: 80, sold_between: 0 };
  it('is added up', () => {
    expect(inTwoPlaces(first, 30)).toBe(80);
    expect(inTwoPlaces(first, 20)).toBe(70);
    expect(inTwoPlaces(first, 40)).toBe(90);
  });
  it('with what was sold in between, as far as that explains what is missing', () => {
    expect(inTwoPlaces({ ...first, sold_between: 10 }, 20)).toBe(80);
    expect(inTwoPlaces({ ...first, sold_between: 10 }, 15)).toBe(75);
    expect(inTwoPlaces({ ...first, sold_between: 10 }, 30)).toBe(80);
    expect(inTwoPlaces({ ...first, sold_between: 10 }, 35)).toBe(85);
    expect(inTwoPlaces({ ...first, sold_between: -5 }, 20)).toBe(70); // given back by a customer
  });
});

describe('when a full count will be over', () => {
  const at = (products: number, to_count: number, created: string) => forecast({ products, to_count, created_at: `${created} 08:00:00` }, '2026-12-24');
  it('is told by the pace so far', () => {
    expect(at(2500, 1500, '2026-12-21')).toEqual({ day: 4, finish: '2026-12-30' });
    expect(at(100, 0, '2026-12-24')).toEqual({ day: 1, finish: '2026-12-24' });
  });
  it('but not before anything is counted, or when it would take years', () => {
    expect(at(2500, 2500, '2026-12-24')).toEqual({ day: 1, finish: null });
    expect(at(2500, 2499, '2026-12-24').finish).toBeNull();
  });
});

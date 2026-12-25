/** What somebody may do, in plain sentences: each stands for some of the permissions. */
import { PRESETS, RIGHTS, give, givenOf, presetOf, take, type RightId } from '@core/common/rights';
import { ALL_PERMISSION_KEYS, type PermissionKey } from '@core/common/permissions';

const set = (...keys: PermissionKey[]) => new Set<PermissionKey>(keys);
const sorted = (keys: Iterable<string>) => [...keys].sort();
const right = (id: RightId) => RIGHTS.find((r) => r.id === id)!;

/** Any mixture of permissions, the same ones at every run. */
function* mixtures(count: number): Generator<Set<PermissionKey>> {
  let seed = 7;
  const next = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  yield set();
  yield new Set(ALL_PERMISSION_KEYS);
  for (let i = 0; i < count; i++) { const share = next(); yield new Set(ALL_PERMISSION_KEYS.filter(() => next() < share)); }
}

it('has every permission in exactly one sentence', () => {
  expect(sorted(RIGHTS.flatMap((r) => r.keys))).toEqual(sorted(ALL_PERMISSION_KEYS));
});

it('says whether all, some or nothing of a sentence is given', () => {
  expect(givenOf(right('stock'), set())).toBe('none');
  expect(givenOf(right('stock'), set('inventory.products.view'))).toBe('some');
  expect(givenOf(right('stock'), set(...right('stock').keys, 'pos.sales'))).toBe('all');
});

it('gives and takes a sentence, and leaves every other permission as it is', () => {
  for (const before of mixtures(60)) {
    for (const { id, keys } of RIGHTS) {
      const given = give(before, id);
      expect(givenOf(right(id), given)).toBe('all');
      for (const key of before) expect(given.has(key)).toBe(true);

      const taken = take(before, id);
      expect(sorted(taken)).toEqual(sorted([...before].filter((key) => !keys.includes(key))));
    }
  }
});

it('comes with what it needs: nobody can count what they cannot see', () => {
  expect(givenOf(right('stock'), give(set(), 'count'))).toBe('all');
  expect(givenOf(right('sell'), give(set(), 'discounts'))).toBe('all');
  expect(givenOf(right('see-invoices'), give(set(), 'pay'))).toBe('all');
  expect(givenOf(right('invoices'), give(set(), 'pay'))).toBe('none');
});

it('adds nothing where the needed part is there already', () => {
  const before = set('inventory.batches.view');
  expect(sorted(give(before, 'broken'))).toEqual(['inventory.batches.damage', 'inventory.batches.view']);
});

it('changes nothing when a sentence is ticked and unticked again', () => {
  for (const { id } of RIGHTS) {
    const before = new Set(ALL_PERMISSION_KEYS.filter((key) => !right(id).keys.includes(key)));
    expect(sorted(take(give(before, id), id))).toEqual(sorted(before));
  }
});

describe('the usual people', () => {
  const may = (id: string) => RIGHTS.filter((r) => givenOf(r, PRESETS.find((p) => p.id === id)!.permissions) === 'all').map((r) => r.id);

  it('are whole sentences, with everything these need', () => {
    for (const { permissions } of PRESETS) {
      for (const r of RIGHTS) expect(givenOf(r, permissions)).not.toBe('some');
      for (const r of RIGHTS.filter((one) => givenOf(one, permissions) === 'all')) expect(sorted(give(permissions, r.id))).toEqual(sorted(permissions));
    }
  });

  it('a cashier sells, a pharmacist also looks after the stock', () => {
    expect(may('cashier')).toEqual(['sell', 'transfers', 'goods-back']);
    expect(may('pharmacist')).toEqual(['sell', 'transfers', 'discounts', 'goods-back', 'stock', 'count', 'broken', 'products', 'see-invoices', 'invoices']);
  });

  it('nobody but the administrator decides who sells what the records do not have, or deletes', () => {
    for (const { permissions } of PRESETS) {
      expect(permissions.has('pos.found')).toBe(false);
      expect(givenOf(right('delete'), permissions)).toBe('none');
    }
    expect(may('deputy')).toHaveLength(RIGHTS.length - 2);
  });

  it('are recognised', () => {
    for (const { id, permissions } of PRESETS) expect(presetOf(new Set([...permissions].reverse()))?.id).toBe(id);
    expect(presetOf(set('pos.sales'))).toBeUndefined();
  });
});

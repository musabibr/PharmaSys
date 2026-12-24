/**
 * Products merged and separated again in the middle of ordinary work: sales,
 * returns, deliveries, damage, stock counts, new pack sizes. In whatever order,
 * no unit gets lost, and a merge that is taken back at once leaves no trace.
 */
import { createTestContext, type TestContext } from '../helpers/test-db';
import { ADMIN, cartLine, createTill } from '../helpers/till';

const SCENARIOS = 12;
const STEPS = 40;

const TABLES = {
  products: 'SELECT id, name, barcode, parent_unit, child_unit, conversion_factor, is_active, merged_into, other_names FROM products ORDER BY id',
  batches: `SELECT id, product_id, batch_number, quantity_base, status, merged_from, cost_per_parent, cost_per_child, cost_per_child_override, selling_price_parent,
            selling_price_child, selling_price_parent_override, selling_price_child_override, price_manually_set_at FROM batches ORDER BY id`,
  sales: 'SELECT id, product_id, batch_id, quantity_base FROM transaction_items ORDER BY id',
  invoices: 'SELECT id, product_id, batch_id, quantity_received, conversion_factor_snapshot FROM purchase_items ORDER BY id',
  counts: 'SELECT * FROM cycle_count_items ORDER BY id',
  places: 'SELECT * FROM count_round_products ORDER BY round_id, product_id',
};
const boss = { id: ADMIN, username: 'admin', role: 'admin' as const };

let ctx: TestContext;
beforeEach(async () => { ctx = await createTestContext(); });
afterEach(() => ctx.destroy());

/** The same numbers every time, so that a failure can be looked into. */
function randomFrom(seed: number) {
  let state = seed;
  const next = () => { state = (state * 1103515245 + 12345) & 0x7fffffff; return state / 0x7fffffff; };
  const int = (from: number, to: number) => from + Math.floor(next() * (to - from + 1));
  return { chance: (share: number) => next() < share, int, pick: <T>(list: readonly T[]) => list[int(0, list.length - 1)] };
}

it.each(Array.from({ length: SCENARIOS }, (_, i) => i + 1))('keeps every unit in scenario %i', async (scenario) => {
  const { chance, int, pick } = randomFrom(scenario * 7919);
  const { services: s, repos } = ctx;
  const till = createTill(ctx);
  const all = <T = any>(sql: string) => repos.base.db.prepare(sql).all() as T[];
  const everything = () => Object.fromEntries(Object.entries(TABLES).map(([name, sql]) => [name, all(sql)]));
  repos.base.db.exec(`UPDATE batches SET status = 'sold_out', quantity_base = 0; UPDATE products SET is_active = 0`);

  const receive = (product_id: number, packSize: number) => s.purchase.createPurchase({
    purchase_date: '2026-12-20', total_amount: 0, payment_plan: { type: 'full', payment_method: 'cash' },
    items: [{
      product_id, quantity: int(1, 8), cost_per_parent: 60 * packSize, selling_price_parent: 100 * packSize,
      expiry_date: `20${int(40, 44)}-0${int(1, 9)}-28`, batch_number: pick(['A1', 'A2', 'B7', 'a1', '']),
    }],
  } as any, ADMIN);

  const ids: number[] = [];
  for (let i = 0; i < 4; i++) {
    const conversion_factor = pick([1, 10, 10, 3]);
    const { id } = await s.product.create({
      name: `Product ${i}`, parent_unit: 'Box', child_unit: conversion_factor > 1 ? 'Strip' : '', conversion_factor, barcode: chance(0.5) ? `9${i}` : undefined,
    }, ADMIN);
    ids.push(id);
    await receive(id, conversion_factor);
  }
  const round = chance(0.6) ? (await s.countRound.create({ name: 'Full', order_by: 'category', part_size: 5 }, boss)).id : null;

  /** What the product with this number is now, also when it was merged into another. */
  const current = async (id: number) => { const p = await s.product.getById(id); return p.merged_into ? await s.product.getById(p.merged_into) : p; };
  const work: Record<string, () => Promise<unknown>> = {
    sell: async () => {
      const [id, isPack] = [pick(ids), chance(0.6)];
      const p = await current(id);
      const [unit_type, unit_price] = isPack || p.conversion_factor === 1 ? ['parent' as const, p.selling_price || 100] : ['child' as const, p.selling_price_child || 10];
      await till.sell([cartLine(id, { unit_type, unit_price, quantity: int(1, 5), conversion_factor: p.conversion_factor })]);
    },
    giveBack: async () => {
      const line = pick(all(`SELECT i.* FROM transaction_items i JOIN transactions t ON t.id = i.transaction_id WHERE t.transaction_type = 'sale'`));
      if (line) await till.giveBack(line.transaction_id, line.batch_id, int(1, line.quantity_base));
    },
    receive: async () => { const id = pick(ids); await receive(id, (await current(id)).conversion_factor); },
    damage: async () => {
      const batch = pick(all('SELECT id, quantity_base FROM batches WHERE quantity_base > 0'));
      if (batch) await s.batch.reportDamage(batch.id, int(1, batch.quantity_base), 'broken', 'damage', ADMIN);
    },
    otherPackSize: async () => await s.product.update(pick(ids), { conversion_factor: pick([3, 10, 12]), child_unit: 'Strip', rescaleStock: pick(['keep_packs', 'keep_units']) }, ADMIN),
    count: async () => {
      const row = pick(all(`SELECT i.id FROM cycle_count_items i JOIN cycle_counts c ON c.id = i.cycle_count_id WHERE c.status = 'in_progress'`));
      if (row && chance(0.85)) await s.cycleCount.recordCount(row.id, int(0, 40), ADMIN);
      else if (round && chance(0.5)) await s.countRound.openPart(round, null, boss);
      else await s.cycleCount.create({ name: 'Count', product_ids: ids.filter(() => chance(0.7)) }, ADMIN);
    },
    finish: async () => {
      const open = pick(all(`SELECT id FROM cycle_counts WHERE status = 'in_progress'`));
      if (open) await s.cycleCount.complete(open.id, { adjust: true, uncounted: pick(['later', 'missing', 'zero']) } as any, ADMIN);
    },
    openAgain: async () => {
      const done = pick(all(`SELECT id FROM cycle_counts WHERE status = 'completed'`));
      if (done) await s.cycleCount.reopen(done.id, ADMIN, 'admin');
    },
    merge: async () => {
      const before = everything();
      const { id } = await s.productMerge.merge(pick(ids), pick(ids), { units: pick(['kept', 'gone']) }, ADMIN);
      if (chance(0.5)) return;
      await s.productMerge.undo(id, ADMIN);
      expect(everything()).toEqual(before);
    },
    separate: async () => {
      const merge = pick(await s.productMerge.getMerges());
      if (merge) await s.productMerge.undo(merge.id, ADMIN);
    },
  };

  const done: string[] = [];
  for (let step = 0; step < STEPS; step++) {
    const name = pick([...Object.keys(work), 'sell', 'sell', 'merge', 'separate', 'count']);
    const before = everything();
    await work[name]().then(() => done.push(name), (err) => {
      if (!(err.statusCode < 500)) throw err;
      expect(everything()).toEqual(before); // refused with a reason, and nothing is half done
    });
    const { data } = await s.report.getProductStockLedger({ limit: 200 });
    expect({ after: done, unexplained: data.filter((r) => r.variance_base !== 0 && ids.includes(r.product_id)) }).toEqual({ after: done, unexplained: [] });
    expect(all(`SELECT id FROM batches WHERE quantity_base < 0 OR (quantity_base = 0 AND status = 'active') OR (quantity_base > 0 AND status = 'sold_out')`)).toEqual([]);
    expect(all('SELECT i.id FROM transaction_items i JOIN batches b ON b.id = i.batch_id WHERE b.product_id <> i.product_id')).toEqual([]);
  }
});

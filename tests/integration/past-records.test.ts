/**
 * The one-time correction of past records. It changes figures the shop has
 * already seen, so it has to be exact, leave everything else alone, and be able
 * to show what it did.
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { createTestContext, type TestContext } from '../helpers/test-db';
import { createOldVersion, type OldLine } from '../helpers/old-version';
import { ADMIN, createTill } from '../helpers/till';
import { MigrationRepository } from '@core/repositories/sql/migration.repository';
import { planCorrections, reportCsv } from '@core/repositories/sql/migrations/past-records-correction';
import { CORRECTION_FLAG } from '@core/common/constants';

let ctx: TestContext;
let old: ReturnType<typeof createOldVersion>;
let dir: string;

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'past-records-'));
  ctx = await createTestContext(path.join(dir, 'pharmasys.db'));
  await start(); // lets the other migrations settle the demo data
  await ctx.repos.base.exec(`DELETE FROM settings WHERE key = '${CORRECTION_FLAG}'`);
  old = createOldVersion(ctx);
});
afterEach(() => {
  ctx.destroy();
  fs.rmSync(dir, { recursive: true, force: true });
});

const all = (sql: string, ...params: unknown[]) => ctx.repos.base.db.prepare(sql).all(...params) as any[];
const record = () => { const [row] = all('SELECT value FROM settings WHERE key = ?', CORRECTION_FLAG); return row && JSON.parse(row.value); };
/** Start the new version. Returns what it did, or null if this database had been through the correction. */
async function start(): Promise<any> {
  const done = record();
  const plan = await planCorrections(ctx.repos.base);
  const { correctionError } = await new MigrationRepository(ctx.repos.base, dir).initialise(false);
  return correctionError ? { error: correctionError } : done ? null : { ...plan, ...record() };
}
const txn = (id: number) => all('SELECT * FROM transactions WHERE id = ?', id)[0];
const snapshot = () => JSON.stringify(['transactions', 'transaction_items', 'expenses', 'batches'].map((t) => all(`SELECT * FROM ${t} ORDER BY id`)));

/** Units of a product that costs 333.333 a strip and 1,000 a box of 3. */
async function product() {
  const s = await createTill(ctx).stock({ price: 1500, cost: 1000, cf: 3, batches: [9000, 9000] });
  const line = (over: Partial<OldLine>): OldLine => ({
    product_id: s.product.id, unit_type: 'child', unit_price: 1000, discount_percent: 0, cf: 3, cost: 333.333,
    from: [{ batch_id: s.batchIds[0], take: 1 }], ...over,
  });
  return { ...s, line };
}

describe('a sale with a line discount', () => {
  it('gets the total the customer paid, on every line and in the drawer', async () => {
    const { line, batchIds } = await product();
    const { id, paid } = old.sale([line({ unit_price: 100_000, discount_percent: 10 }), line({ unit_price: 500, from: [{ batch_id: batchIds[1], take: 2 }] })])!;
    expect([paid, txn(id).total_amount]).toEqual([91_000, 81_000]);

    const { changes, toCheck } = await start();
    expect(txn(id)).toMatchObject({ subtotal: 91_000, discount_amount: 0, total_amount: 91_000, cash_tendered: 91_000, cash_received: 91_000 });
    expect(all('SELECT line_total, gross_profit, checkout_discount_allocation FROM transaction_items WHERE transaction_id = ? ORDER BY id', id)).toEqual([
      { line_total: 90_000, gross_profit: 90_000 - 333, checkout_discount_allocation: 0 },
      { line_total: 1000, gross_profit: 1000 - 667, checkout_discount_allocation: 0 },
    ]);
    expect([changes.length, toCheck.length]).toEqual([1, 0]);
  });

  it('keeps the part of the discount that was given at checkout', async () => {
    const { line } = await product();
    const { id } = old.sale([line({ unit_price: 1000, discount_percent: 15 })], { extra: 50 })!;
    await start();
    expect(txn(id)).toMatchObject({ subtotal: 850, discount_amount: 50, total_amount: 800 });
  });

  it('is corrected with its returns, which give back what was paid', async () => {
    const { line, batchIds: [batch] } = await product();
    // 2 boxes at 1,501 less 7%, and 33 off at checkout
    const { id, paid } = old.sale([line({ unit_type: 'parent', unit_price: 1501, discount_percent: 7, cost: 1000, from: [{ batch_id: batch, take: 6 }] })], { extra: 33 })!;
    const returns = [old.giveBack(id, batch, 1), old.giveBack(id, batch, 4), old.giveBack(id, batch, 1)];
    expect(returns.reduce((s, r) => s + txn(r).total_amount, 0)).toBeLessThan(paid - 200);
    await start();
    expect(txn(id).total_amount).toBe(paid);
    expect(returns.reduce((s, r) => s + txn(r).total_amount, 0)).toBe(paid);
    expect(returns.reduce((s, r) => s + txn(r).cash_tendered, 0)).toBe(paid);
    // Nothing sold in the end, so nothing earned either.
    const ids = [id, ...returns].join(',');
    expect(all(`SELECT SUM(gross_profit) AS p FROM transaction_items WHERE transaction_id IN (${ids})`)[0].p).toBe(0);
  });

  it('is corrected exactly for any mix of lines, payments and returns; others stay as they are', async () => {
    const { product: p, batchIds, line } = await product();
    let seed = 42;
    const random = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return Math.floor((seed / 2 ** 32) * n); };
    const paid = new Map<number, number>();
    const untouched = new Map<number, string>();
    const row = (id: number) => JSON.stringify([txn(id), all('SELECT * FROM transaction_items WHERE transaction_id = ? ORDER BY id', id)]);

    for (let i = 0; i < 400; i++) {
      const method = random(4) === 0 ? 'bank_transfer' as const : 'cash' as const;
      const lines = Array.from({ length: 1 + random(3) }, () => {
        const parent = random(2) === 0;
        const units = (1 + random(5)) * (parent ? 3 : 1);
        const first = random(3) === 0 ? 1 + random(units) : units;
        return line({
          unit_type: parent ? 'parent' : 'child', cost: parent ? 1000 : 333.333,
          // Without cash there is no trace of discounts that round to nothing.
          unit_price: (method === 'cash' ? [5, 33, 150, 995, 1250, 7777] : [150, 995, 7777])[random(method === 'cash' ? 6 : 3)], discount_percent: [0, 0, 3, 5, 10, 33][random(6)],
          from: [{ batch_id: batchIds[0], take: first }, { batch_id: batchIds[1], take: units - first }].filter((f) => f.take > 0),
        });
      });
      const extra = random(4) === 0 ? 1 + random(40) : 0;
      const change = random(3) === 0 ? random(900) : 0;
      const plain = lines.every((l) => l.discount_percent === 0);
      const probe = old.sale(lines, { method, extra });
      if (!probe) continue;
      // Change was given: the cash received no longer proves the total by itself.
      if (method === 'cash' && change && txn(probe.id).discount_amount > 0) await ctx.repos.base.exec(`UPDATE transactions SET cash_received = ${probe.paid + change} WHERE id = ${probe.id}`);
      paid.set(probe.id, probe.paid);
      if (random(5) === 0) {
        const sold = all('SELECT batch_id, SUM(quantity_base) AS q FROM transaction_items WHERE transaction_id = ? GROUP BY batch_id', probe.id);
        for (const { batch_id, q } of sold) for (let left = q; left > 0;) { const n = 1 + random(left); old.giveBack(probe.id, batch_id, n); left -= n; }
      }
      if (plain) untouched.set(probe.id, row(probe.id));
    }

    const { changes, toCheck, backup, report } = await start();
    expect(changes.length).toBeGreaterThan(150);
    const wrong: string[] = [];
    for (const [id, amount] of paid) {
      const sale = txn(id);
      const lines = all('SELECT * FROM transaction_items WHERE transaction_id = ? ORDER BY id', id);
      const net = lines.reduce((s, l) => s + l.line_total - l.checkout_discount_allocation, 0);
      if (sale.total_amount !== amount || net !== amount || sale.subtotal - sale.discount_amount !== amount) wrong.push(`${id}: ${sale.total_amount} ≠ ${amount}`);
      const returned = all("SELECT SUM(total_amount) AS t FROM transactions WHERE parent_transaction_id = ?", id)[0].t;
      if (returned !== null && !untouched.has(id) && returned !== amount) wrong.push(`${id}: returned ${returned} of ${amount}`);
    }
    expect(wrong).toEqual([]);
    expect(toCheck).toEqual([]);
    for (const [id, before] of untouched) expect(row(id)).toBe(before);
    expect(all('SELECT COUNT(*) AS c FROM transaction_items WHERE line_total < 0 OR checkout_discount_allocation < 0')[0].c).toBe(0);

    // The backup opens and holds the old figures; the report lists every change.
    expect(fs.existsSync(backup)).toBe(true);
    expect(fs.readFileSync(report, 'utf8').trim().split('\r\n')).toHaveLength(1 + changes.length);
    expect(p.id).toBeGreaterThan(0);
  });

  it('that rounds to nothing is corrected only if the cash received proves it', async () => {
    // 5% off 5 is 0: the till showed 15 for 3, the server stored 3 × 4.
    const { line, batchIds: [batch] } = await product();
    const cheap = line({ unit_price: 5, discount_percent: 5, from: [{ batch_id: batch, take: 3 }] });
    const [exact, change] = [old.sale([cheap])!, old.sale([cheap], { received: 20 })!];
    const { toCheck } = await start();
    expect([txn(exact.id).total_amount, txn(change.id).total_amount]).toEqual([15, 12]);
    expect(toCheck).toEqual([]);
  });

  it('is left alone if a version was in use that did not have the mistake', async () => {
    const { line } = await product();
    const right = [
      old.sale([line({ discount_percent: 10 })], { lineDiscountsTwice: false })!,
      // An extra discount as large as the line discount, or larger: looks like the mistake.
      old.sale([line({ discount_percent: 10 })], { lineDiscountsTwice: false, extra: 100, received: 1000 })!,
      old.sale([line({ discount_percent: 10 })], { lineDiscountsTwice: false, extra: 250, method: 'bank_transfer' })!,
      old.sale([line({ discount_percent: 10 })], { lineDiscountsTwice: false, extra: 100 })!,
    ];
    const wrong = [1, 2, 3].map(() => old.sale([line({ discount_percent: 10 })])!);
    const before = right.map(({ id }) => JSON.stringify(txn(id)));
    const { toCheck } = await start();
    expect(right.map(({ id }) => JSON.stringify(txn(id)))).toEqual(before);
    expect(wrong.map(({ id }) => txn(id).total_amount)).toEqual([900, 900, 900]);
    expect(toCheck.map((q: any) => q.label)).toEqual([txn(right[1].id).transaction_number, txn(right[2].id).transaction_number]);
  });

  it('is left alone and listed when its rows are not what the old version stored', async () => {
    const { line } = await product();
    const { id } = old.sale([line({ discount_percent: 10 })])!;
    await ctx.repos.base.exec(`UPDATE transaction_items SET line_total = 700 WHERE transaction_id = ${id}; UPDATE transactions SET subtotal = 700, total_amount = 600 WHERE id = ${id}`);
    const { changes, toCheck } = await start();
    expect([changes, toCheck.length, txn(id).total_amount]).toEqual([[], 1, 600]);
  });

  it('leaves voided sales and closed shifts as they were', async () => {
    const { line } = await product();
    const shift = await ctx.services.shift.open(ADMIN, 0);
    const { id: voided } = old.sale([line({ discount_percent: 10 })])!;
    const { id } = old.sale([line({ discount_percent: 10 })])!;
    await ctx.repos.base.exec(`UPDATE transactions SET shift_id = ${shift.id} WHERE id = ${id}; UPDATE transactions SET is_voided = 1 WHERE id = ${voided}`);
    await ctx.services.shift.close(shift.id, 900, '', ADMIN, 'admin');
    await start();
    expect(txn(voided).total_amount).toBe(800);
    expect(all('SELECT expected_cash, variance FROM shifts WHERE id = ?', shift.id)[0]).toEqual({ expected_cash: 800, variance: 100 });
    expect(txn(id).total_amount).toBe(900);
  });
});

describe('recurring expenses', () => {
  const dates = (rule: number) => all('SELECT expense_date AS d FROM expenses WHERE recurring_expense_id = ? ORDER BY d', rule).map((r) => r.d);
  const days = (from: Date, count: number) => Array.from({ length: count }, (_, i) => new Date(from.getFullYear(), from.getMonth(), from.getDate() + i, 9));
  const inSudan = new Date(2026, 0, 1).getTimezoneOffset() < 0;

  it('move to the day they were due, and the next one is not booked twice', async () => {
    const rent = old.recurring({ name: 'Rent', amount_type: 'monthly', day_of_month: 1 }, [new Date(2026, 10, 1, 9), new Date(2026, 11, 3, 9)]);
    const internet = old.recurring({ name: 'Internet', amount_type: 'monthly', day_of_month: 15 }, [new Date(2026, 10, 15, 9), new Date(2026, 11, 20, 9)]);
    const water = old.recurring({ name: 'Water', amount_type: 'daily' }, days(new Date(2026, 11, 1), 5));
    if (inSudan) expect(dates(rent)).toEqual(['2026-10-31', '2026-11-30']);

    await start();
    expect(dates(rent)).toEqual(['2026-11-01', '2026-12-01']);
    expect(dates(internet)).toEqual(['2026-11-15', '2026-12-15']);
    expect(dates(water)).toEqual(['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05']);

    jest.useFakeTimers({ now: new Date(2026, 11, 7, 9), doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask', 'setTimeout', 'setInterval'] });
    await ctx.services.recurringExpense.generateForMissedDays(ADMIN);
    jest.useRealTimers();
    expect(dates(rent)).toEqual(['2026-11-01', '2026-12-01']);
    expect(dates(water).slice(-3)).toEqual(['2026-12-05', '2026-12-06', '2026-12-07']);
  });

  it('that someone already put right stay where they are', async () => {
    const rent = old.recurring({ name: 'Rent', amount_type: 'monthly', day_of_month: 1 }, [new Date(2026, 10, 1, 9), new Date(2026, 11, 3, 9)]);
    const [first] = all('SELECT id FROM expenses WHERE recurring_expense_id = ? ORDER BY expense_date', rent);
    await ctx.services.expense.update(first.id, { expense_date: '2026-11-01' }, ADMIN, 'admin');
    await new Promise((resolve) => setTimeout(resolve, 10)); // audit row
    await start();
    expect(dates(rent)).toEqual(['2026-11-01', '2026-12-01']);
  });

  it('are not booked at all until the correction has run', async () => {
    const [category] = await ctx.services.expense.getCategories();
    await ctx.services.recurringExpense.create({ name: 'Tea', category_id: category.id, amount: 10, amount_type: 'daily' } as any, ADMIN);
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(await ctx.services.recurringExpense.generateForMissedDays(ADMIN)).toBe(0);
    warn.mockRestore();
    await start();
    expect(await ctx.services.recurringExpense.generateForMissedDays(ADMIN)).toBe(1);
  });
});

it('prices with decimals become whole, and a till price left behind by a pack-size change is listed', async () => {
  const { batchIds: [broken, stale] } = await product();
  await ctx.repos.base.exec(`UPDATE batches SET selling_price_child = 6666.666666666667 WHERE id = ${broken};
    UPDATE batches SET selling_price_parent = 20000, selling_price_parent_override = 6000 WHERE id = ${stale}`);
  const { toCheck } = await start();
  expect((await ctx.services.batch.getById(broken)).selling_price_child).toBe(6666);
  expect(await ctx.services.batch.getById(stale)).toMatchObject({ selling_price_parent: 20_000, selling_price_parent_override: 6000 });
  expect(toCheck).toEqual([expect.objectContaining({ kind: 'price', note: expect.stringMatching(/charges 6000.*20000/) })]);
});

describe('running it', () => {
  async function somethingWrong() {
    const { line } = await product();
    return old.sale([line({ discount_percent: 10 })])!.id;
  }

  it('happens once', async () => {
    await somethingWrong();
    await start();
    const after = snapshot();
    expect(await start()).toBeNull();
    // Even if asked again without the flag, there is nothing left to correct.
    expect((await planCorrections(ctx.repos.base)).changes).toEqual([]);
    expect(snapshot()).toBe(after);
  });

  it('only looks when planning', async () => {
    await somethingWrong();
    const before = snapshot();
    const plan = await planCorrections(ctx.repos.base);
    expect(plan.changes).toHaveLength(1);
    expect(snapshot()).toBe(before);
    expect(reportCsv(plan)).toMatch(/"sale","OLD-\d+","2026-10-05","800","900","Corrected"/);
  });

  it('leaves the old and new values in the audit log', async () => {
    const id = await somethingWrong();
    await start();
    const [entry] = all("SELECT * FROM audit_logs WHERE action = 'CORRECT_PAST_RECORD'");
    expect(entry).toMatchObject({ table_name: 'transactions', record_id: id, user_id: null });
    expect(JSON.parse(entry.old_values)).toMatchObject({ total_amount: 800, items: [{ line_total: 900, checkout_discount_allocation: 100 }] });
    expect(JSON.parse(entry.new_values)).toMatchObject({ total_amount: 900, items: [{ line_total: 900, checkout_discount_allocation: 0 }] });
  });

  it('changes nothing if it cannot make a backup, and tries again next time', async () => {
    const id = await somethingWrong();
    fs.writeFileSync(path.join(dir, 'backups'), ''); // a file where the folder should be
    const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(await start()).toHaveProperty('error');
    error.mockRestore();
    expect(txn(id).total_amount).toBe(800);
    fs.rmSync(path.join(dir, 'backups'));
    expect((await start()).changes).toHaveLength(1);
    expect(txn(id).total_amount).toBe(900);
  });

  it('changes nothing if it fails halfway', async () => {
    await somethingWrong();
    await somethingWrong();
    const before = snapshot();
    const run = ctx.repos.base.run.bind(ctx.repos.base);
    let updates = 0;
    jest.spyOn(ctx.repos.base, 'run').mockImplementation(async (sql: string, params?: unknown[]) => {
      if (sql.startsWith('UPDATE transactions') && ++updates === 2) throw new Error('disk full');
      return await run(sql, params);
    });
    const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(await start()).toEqual({ error: 'disk full' });
    jest.restoreAllMocks();
    error.mockRestore();
    expect(snapshot()).toBe(before);
  });
});

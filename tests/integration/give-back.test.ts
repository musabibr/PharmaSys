/** Goods that expire soon, by the supplier they came from, and what happens when he takes them back. */
import { createTestContext, type TestContext } from '../helpers/test-db';
import { ADMIN, cartLine, createTill } from '../helpers/till';
import { addDaysISO, todayLocalISO } from '@core/common/dates';
import { addMonths, leftOf } from '@core/common/give-back';
import { REASONS } from '@core/common/stock-check';
import type { PermissionKey } from '@core/common/permissions';
import type { UserPublic } from '@core/types/models';

let ctx: TestContext;
let boss: UserPublic;
let till: ReturnType<typeof createTill>;
const today = todayLocalISO();
const day = (days: number) => addDaysISO(today, days);
const run = (sql: string, ...params: unknown[]) => ctx.repos.base.run(sql, params);
const returns = (months = 3, user = boss) => ctx.services.batch.getReturns(months, user);
/** "Supplier: 20 of invoice, 5 of invoice" */
const inWords = async (months = 3) => (await returns(months)).map((s) => `${s.supplier_name}: ${s.items.map((i) => `${i.quantity_base} of ${i.invoice_reference}`).join(', ')}`);

beforeEach(async () => {
  ctx = await createTestContext();
  boss = await ctx.services.user.getById(ADMIN);
  till = createTill(ctx);
  await run(`UPDATE batches SET status = 'sold_out', quantity_base = 0`);
});
afterEach(() => ctx.destroy());

const supplier = async (name: string) => (await ctx.services.purchase.createSupplier({ name } as never, ADMIN)).id;
const product = async () => (await till.stock({ price: 1000, cf: 10, batches: [] })).product.id;
/** Two boxes for 500 each on an invoice; they expire in 60 days. Answers the invoice and the batch. */
async function invoice(supplier_id: number | null, product_id: number, invoice_reference: string, daysAgo = 10) {
  const { id } = await ctx.services.purchase.createPurchase({
    supplier_id, purchase_date: day(-daysAgo), invoice_reference, total_amount: 1000, payment_plan: { type: 'installments', installments: [{ due_date: day(30), amount: 1000 }] },
    items: [{ product_id, quantity: 2, cost_per_parent: 500, selling_price_parent: 1000, expiry_date: '06/60' }],
  } as never, ADMIN);
  const { batch_id } = (await ctx.repos.base.getOne<{ batch_id: number }>('SELECT batch_id FROM purchase_items WHERE purchase_id = ?', [id]))!;
  await run('UPDATE batches SET expiry_date = ? WHERE id = ?', day(60), batch_id);
  return { id, batch_id };
}

it('says what came from whom, on which invoice, and what it has cost', async () => {
  const noor = await supplier('Noor');
  const p = await product();
  const { id, batch_id } = await invoice(noor, p, '4711');
  await till.sell([cartLine(p, { conversion_factor: 10, unit_type: 'child', quantity: 4 })]);
  expect(await returns()).toEqual([{ supplier_id: noor, supplier_name: 'Noor', items: [expect.objectContaining({
    batch_id, product_id: p, quantity_base: 16, expiry_date: day(60), purchase_id: id, invoice_reference: '4711', purchase_date: day(-10), cost: 800,
  })] }]);
  expect(await returns(1)).toEqual([]);
});

it('knows what is left of a batch that came on two invoices', async () => {
  const p = await product();
  const first = await invoice(await supplier('Noor'), p, 'old', 40);
  const second = await invoice(await supplier('Azal'), p, 'new', 5);
  // Both deliveries lie in one batch.
  await run('UPDATE purchase_items SET batch_id = ? WHERE batch_id = ?', first.batch_id, second.batch_id);
  await run('UPDATE batches SET quantity_base = 25 WHERE id = ?', first.batch_id);
  await run(`UPDATE batches SET quantity_base = 0, status = 'sold_out' WHERE id = ?`, second.batch_id);
  expect(await inWords()).toEqual(['Azal: 20 of new', 'Noor: 5 of old']);
  await run('UPDATE batches SET quantity_base = 43 WHERE id = ?', first.batch_id); // 3 more than were ever bought
  expect(await inWords()).toEqual(['Azal: 20 of new', 'Noor: 20 of old', 'null: 3 of null']);
});

it('still knows it after two products were merged', async () => {
  const [kept, gone] = [await product(), await product()];
  await invoice(await supplier('Noor'), gone, '12');
  await ctx.services.productMerge.merge(kept, gone, {} as never, ADMIN);
  const [{ items }] = await returns();
  expect(items).toEqual([expect.objectContaining({ product_id: kept, invoice_reference: '12', quantity_base: 20 })]);
});

it('does not know it for a deleted invoice, one without a supplier, and goods entered by hand', async () => {
  const p = await product();
  const { id } = await invoice(await supplier('Noor'), p, '1');
  await run('DELETE FROM purchases WHERE id = ?', id);
  await invoice(null, p, '2');
  const { batchIds } = await till.stock({ price: 700, batches: [6] });
  await run('UPDATE batches SET expiry_date = ? WHERE id = ?', day(20), batchIds[0]);
  const [unknown, ...others] = await returns();
  expect(others).toEqual([]);
  expect(unknown).toMatchObject({ supplier_id: null, supplier_name: null });
  expect(unknown.items.map((i) => [i.quantity_base, i.invoice_reference])).toEqual([[6, null], [20, null], [20, '2']]);
});

describe('when he takes them back', () => {
  const reason = REASONS.givenBack('Noor');
  const profit = async () => { const { left, ...rest } = await ctx.services.report.getProfit(today, today, boss); return { left, rest }; };

  it('they leave the stock without a loss, and what is owed stays, also after Undo', async () => {
    const noor = await supplier('Noor');
    const p = await product();
    const { id, batch_id } = await invoice(noor, p, '4711');
    const other = (await till.stock({ price: 900, cost: 300, batches: [5] })).batchIds[0];
    const owed = async () => ctx.repos.base.getOne('SELECT total_amount, total_paid, payment_status FROM purchases WHERE id = ?', [id]);
    const [profitBefore, owedBefore] = [await profit(), await owed()];

    const { undo_id } = await ctx.services.batch.takeOut([{ batch_id, quantity_base: 20 }], reason, 'correction', ADMIN);
    expect((await ctx.services.batch.getById(batch_id)).quantity_base).toBe(0);
    expect(await returns()).toEqual([]);
    expect(await profit()).toEqual(profitBefore);
    expect(await owed()).toEqual(owedBefore);

    await ctx.services.batch.undo(undo_id, ADMIN);
    expect(await inWords()).toEqual(['Noor: 20 of 4711']);
    expect(await profit()).toEqual(profitBefore);
    expect(await owed()).toEqual(owedBefore);

    // Damage is a loss, so this test would notice one.
    await ctx.services.batch.takeOut([{ batch_id: other, quantity_base: 2 }], 'Damaged', 'damage', ADMIN);
    expect((await profit()).left).toBe(profitBefore.left - 600);
  });

  it('the stock check explains it, and what a count found too many stays a difference', async () => {
    const p = await product();
    const { batch_id } = await invoice(await supplier('Noor'), p, '4711');
    const stockCheck = async () => {
      const { on_hand, difference, unexplained, movements } = await ctx.services.stockCheck.getOne(p, 90, boss);
      return { on_hand, difference, unexplained, moved: Object.fromEntries(movements.map((m) => [m.kind, m.units])) };
    };
    // More than the records say, which a count found: as much as goes back later.
    const { id: countId } = await ctx.services.cycleCount.create({ name: 'Shelf A' } as never, ADMIN);
    const { items } = await ctx.services.cycleCount.start(countId, ADMIN, [p]);
    await ctx.services.cycleCount.recordCount(items![0].id, 25, ADMIN);
    await ctx.services.cycleCount.complete(countId, { adjust: true, uncounted: 'keep' }, ADMIN);
    const before = await stockCheck();
    expect(before).toEqual({ on_hand: 25, difference: 5, unexplained: 0, moved: { bought: 20 } });

    const { undo_id } = await ctx.services.batch.takeOut([{ batch_id, quantity_base: 5 }], reason, 'correction', ADMIN);
    expect(await stockCheck()).toEqual({ on_hand: 20, difference: 5, unexplained: 0, moved: { bought: 20, corrected: -5 } });
    expect((await ctx.services.stockCheck.getRecords(p, 'corrected')).data).toMatchObject([{ units: -5, note: reason, username: 'admin' }]);
    await ctx.services.batch.undo(undo_id, ADMIN);
    expect(await stockCheck()).toEqual(before);
  });

  it('the invoice can still be paid', async () => {
    const { id, batch_id } = await invoice(await supplier('Noor'), await product(), '4711');
    await ctx.services.batch.takeOut([{ batch_id, quantity_base: 20 }], reason, 'correction', ADMIN);
    await ctx.services.purchase.payInvoice(id, 1000, 'bank_transfer', ADMIN, 'T-1');
    expect(await ctx.repos.base.getOne('SELECT total_amount, total_paid, payment_status FROM purchases WHERE id = ?', [id])).toEqual({ total_amount: 1000, total_paid: 1000, payment_status: 'paid' });
  });
});

describe('only for those who may know', () => {
  const user = async (...permissions: PermissionKey[]) => {
    const { id } = await ctx.services.user.create({ username: `u${Math.random()}`, password: 'secret-123', full_name: 'U', role: 'cashier', permissions }, ADMIN);
    return await ctx.services.user.getById(id);
  };
  beforeEach(async () => { await invoice(await supplier('Noor'), await product(), '4711'); });

  it('what the goods have cost', async () => {
    const list = await returns(3, await user('inventory.batches.view', 'purchases.view'));
    expect(list[0].items).toHaveLength(1);
    expect(JSON.stringify(list)).not.toMatch(/cost|1000/);
  });
  it('from whom the shop buys', async () => {
    await expect(returns(3, await user('inventory.batches.view'))).rejects.toThrow();
  });
});

it('divides and counts months right', () => {
  expect(leftOf(5, [])).toEqual({ parts: [], rest: 5 });
  expect(leftOf(5, [{ units: 0 }, { units: 3 }, { units: 9 }]).parts.map((p) => p.units)).toEqual([3, 2]);
  expect(['2026-12-24', '2026-08-31', '2028-01-31', '2026-11-30'].map((iso) => addMonths(iso, 1))).toEqual(['2027-01-24', '2026-09-30', '2028-02-29', '2026-12-30']);
  expect(addMonths('2026-12-24', 6)).toBe('2027-06-24');
});

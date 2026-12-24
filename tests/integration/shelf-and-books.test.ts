/**
 * A shop at random: sales, returns, deliveries, thefts, invoices typed in twice
 * or wrongly and put right later, and stock counts that are opened, finished
 * and opened again in between. After every step the system has to agree with an
 * independent record of the shelf, except for mistakes that nobody has found
 * yet. Those are known here, so the difference has to be exactly them.
 */
import { createTestContext, type TestContext } from '../helpers/test-db';
import { ADMIN, cartLine, createTill } from '../helpers/till';
import { toLocalISODate } from '@core/common/dates';

const PRICE = 100;
const today = toLocalISODate(new Date());

/** Something that makes the system say `units` more than there are. */
interface Mistake {
  product: number;
  units: number;
  step: number;
  /** The count that found it, as long as that stands. */
  foundBy: number | null;
  corrected: boolean;
  /** Puts the record right. */
  undo?: () => Promise<unknown>;
}

/** The entries of the open count: which step the shelf was counted at. */
interface OpenCount { id: number; rows: Map<number, { item: number; step: number | null }> }

async function shop(seed: number, ctx: TestContext) {
  let state = seed * 7919 + 13;
  const random = (n: number) => { state = (state * 1103515245 + 12345) % 2147483648; return Math.floor((state / 2147483648) * n); };
  const pick = <T,>(list: T[]): T | undefined => list[random(list.length)];
  const till = createTill(ctx);
  const s = ctx.services;

  const products: number[] = [];
  const shelf = new Map<number, number>();
  const mistakes: Mistake[] = [];
  const sales: Array<{ id: number; product: number; batch: number; left: number; whole: boolean }> = [];
  const finished: Array<{ id: number; rows: Map<number, number> }> = [];
  let open: OpenCount | null = null;
  let step = 0;

  const move = (product: number, units: number) => shelf.set(product, shelf.get(product)! + units);
  const books = async (product: number) => (await s.batch.getByProduct(product)).reduce((sum, b) => sum + b.quantity_base, 0);
  const hidden = (product: number) => mistakes.filter((m) => m.product === product && !m.corrected && m.foundBy === null);
  const error = (product: number) => hidden(product).reduce((sum, m) => sum + m.units, 0);
  const buy = async (product: number, quantity: number) => {
    const { id } = await s.purchase.createPurchase({
      purchase_date: today, total_amount: 0, payment_plan: { type: 'full', payment_method: 'cash' },
      items: [{ product_id: product, quantity, cost_per_parent: 60, selling_price_parent: PRICE, expiry_date: `0${1 + random(9)}/${31 + random(9)}` }],
    } as never, ADMIN);
    return { id, line: (await s.purchase.getItems(id))[0].id };
  };
  const mistake = (product: number, units: number, undo?: Mistake['undo']) =>
    mistakes.push({ product, units, step, foundBy: null, corrected: false, undo });

  for (let i = 0; i < 3; i++) {
    const { product } = await till.stock({ price: PRICE, cf: 1, batches: [] });
    products.push(product.id);
    shelf.set(product.id, 0);
    await buy(product.id, 20 + random(20));
    move(product.id, await books(product.id));
  }

  /** What the person with the list does before finishing: count again what was changed by hand meanwhile. */
  const recount = async (count: OpenCount) => {
    for (const row of (await s.cycleCount.getById(count.id)).items!) {
      if (!row.variance || !row.corrected_since) continue;
      await s.cycleCount.recordCount(row.id, shelf.get(row.product_id)!, ADMIN);
      count.rows.get(row.product_id)!.step = step;
    }
  };

  const actions: Record<string, () => Promise<unknown>> = {
    sell: async () => {
      const product = pick(products)!;
      const quantity = 1 + random(9);
      if (Math.min(shelf.get(product)!, await books(product)) < quantity) return;
      const { sale } = await till.sell([cartLine(product, { unit_price: PRICE, quantity })]);
      move(product, -quantity);
      const lines = (await s.transaction.getById(sale.id)).items!;
      for (const line of lines) sales.push({ id: sale.id, product, batch: line.batch_id, left: line.quantity_base, whole: lines.length === 1 });
    },
    giveBack: async () => {
      const sale = pick(sales.filter((x) => x.left > 0));
      if (!sale) return;
      const quantity = 1 + random(sale.left);
      await till.giveBack(sale.id, sale.batch, quantity);
      Object.assign(sale, { left: sale.left - quantity, whole: false });
      move(sale.product, quantity);
    },
    void: async () => {
      const sale = pick(sales.filter((x) => x.whole && x.left > 0));
      if (!sale) return;
      await s.transaction.voidTransaction(sale.id, 'x', ADMIN, false, 'admin');
      move(sale.product, sale.left);
      sale.left = 0;
    },
    deliver: async () => {
      const product = pick(products)!;
      const quantity = 5 + random(20);
      await buy(product, quantity);
      move(product, quantity);
    },
    typedTwice: async () => {
      const product = pick(products)!;
      const quantity = 5 + random(20);
      const { id, line } = await buy(product, quantity);
      mistake(product, quantity, () => random(2) ? s.purchase.deletePurchase(id, ADMIN, true) : s.purchase.deletePurchaseItem(line, ADMIN));
    },
    typedWrong: async () => {
      const product = pick(products)!;
      const [real, typed] = [3 + random(15), 3 + random(15)];
      const { line } = await buy(product, typed);
      move(product, real);
      mistake(product, typed - real, () => s.purchase.updatePurchaseItem(line, { quantity_received: real }, ADMIN));
    },
    correct: async () => {
      const wrong = pick(mistakes.filter((m) => m.undo && !m.corrected));
      if (!wrong) return;
      await wrong.undo!();
      wrong.corrected = true;
    },
    steal: async () => {
      const product = pick(products)!;
      const quantity = Math.min(shelf.get(product)!, 1 + random(4));
      if (quantity === 0) return;
      move(product, -quantity);
      mistake(product, quantity);
    },
    breakOne: async () => {
      const product = pick(products)!;
      const batch = (await s.batch.getByProduct(product)).find((b) => b.quantity_base > 0);
      if (!batch || !shelf.get(product)) return;
      await s.batch.reportDamage(batch.id, 1, 'x', 'damage', ADMIN);
      move(product, -1);
    },
    reportedByMistake: async () => {
      const product = pick(products)!;
      const batch = (await s.batch.getByProduct(product)).find((b) => b.quantity_base > 1);
      if (!batch) return;
      await s.batch.reportDamage(batch.id, 2, 'x', 'damage', ADMIN);
      const { data: [report] } = await s.batch.getAdjustments({ product_id: product });
      mistake(product, -2, () => s.batch.reverseAdjustment(report.id, ADMIN));
    },
    editByHand: async () => {
      const product = pick(products)!;
      const batch = (await s.batch.getByProduct(product)).find((b) => b.quantity_base - error(product) >= 0);
      if (!batch || error(product) === 0) return;
      await s.batch.update(batch.id, { quantity_base: batch.quantity_base - error(product), reason: 'x', version: batch.version }, ADMIN);
      for (const m of hidden(product)) Object.assign(m, { corrected: true });
    },
    startCount: async () => {
      if (open) return;
      const count = await s.cycleCount.create({ name: `C${step}`, product_ids: products.filter(() => random(3) > 0) }, ADMIN);
      open = { id: count.id, rows: new Map(count.items!.map((i) => [i.product_id, { item: i.id, step: null }])) };
    },
    count: async () => {
      const row = open && pick([...open.rows]);
      if (!row) return;
      await s.cycleCount.recordCount(row[1].item, shelf.get(row[0])!, ADMIN);
      row[1].step = step;
    },
    finish: async () => {
      if (!open) return;
      await recount(open);
      // What can't be taken off would have to be sold goods the system never had: too few in stock to say.
      const rows = (await s.cycleCount.getById(open.id)).items!;
      const leave_out = rows.filter((i) => i.variance && i.stock_now! + i.variance < 0).map((i) => i.id);
      const { items } = await s.cycleCount.complete(open.id, { adjust: true, uncounted: 'keep', leave_out }, ADMIN);
      const booked = new Map(items!.filter((i) => i.status === 'verified').map((i) => [i.product_id, open!.rows.get(i.product_id)!.step!]));
      for (const [product, counted] of booked) for (const m of hidden(product)) if (m.step <= counted) m.foundBy = open.id;
      finished.push({ id: open.id, rows: booked });
      open = null;
    },
    cancel: async () => {
      if (!open || random(3)) return;
      await s.cycleCount.cancel(open.id, ADMIN);
      open = null;
    },
    reopen: async () => {
      const last = finished[finished.length - 1];
      if (open || !last) return;
      const before = finished.slice(0, -1);
      // Going back would need more goods than there are left.
      for (const product of last.rows.keys()) {
        const back = mistakes.filter((m) => m.product === product && m.foundBy === last.id && !m.corrected).reduce((sum, m) => sum + m.units, 0);
        if ((await books(product)) + back < 0 || before.some((c) => c.rows.has(product))) return;
      }
      const { items } = await s.cycleCount.reopen(last.id, ADMIN);
      for (const m of mistakes) if (m.foundBy === last.id) m.foundBy = null;
      open = { id: last.id, rows: new Map(items!.map((i) => [i.product_id, { item: i.id, step: last.rows.get(i.product_id) ?? null }])) };
      finished.pop();
    },
  };

  const names = [...Object.keys(actions), 'sell', 'sell', 'sell', 'sell', 'deliver', 'count', 'count', 'count', 'startCount', 'correct', 'correct', 'finish'];
  const history: string[] = [];
  const done: Record<string, number> = {};
  for (step = 1; step <= 60; step++) {
    const name = pick(names)!;
    try {
      await actions[name]();
      done[name] = (done[name] ?? 0) + 1;
    } catch (err) {
      const { statusCode } = err as { statusCode?: number };
      if (statusCode !== 422) throw Object.assign(err as Error, { message: `${(err as Error).message}\nseed ${seed}: ${history.join(', ')}, ${name}` });
    }
    history.push(name);
    // A moment passes: voids know no more than a second.
    for (const column of ['counted_at', 'entered_at']) ctx.repos.base.db.exec(`UPDATE cycle_count_items SET ${column} = datetime(${column}, '-2 seconds')`);
    ctx.repos.base.db.exec(`UPDATE transactions SET voided_at = datetime(voided_at, '-2 seconds') WHERE is_voided = 1`);
    for (const product of products) {
      const [is, shouldBe] = [await books(product), shelf.get(product)! + error(product)];
      if (is !== shouldBe) throw new Error(`Seed ${seed}, step ${step}: ${is} in the system, should be ${shouldBe} after ${history.join(', ')}`);
    }
  }
  const { data } = await s.report.getProductStockLedger({ page: 1, limit: 200 });
  for (const product of products) expect(data.find((r) => r.product_id === product)).toMatchObject({ variance_base: 0 });
  return done;
}

/** More of them after a change here: SHOPS=100 FIRST=1000 npx jest shelf-and-books */
it('the system says what is on the shelf, whatever happens around a count', async () => {
  const shops = Number(process.env.SHOPS) || 15;
  const first = Number(process.env.FIRST) || 0;
  const total: Record<string, number> = {};
  for (let seed = first + 1; seed <= first + shops; seed++) {
    const ctx = await createTestContext();
    try {
      for (const [name, times] of Object.entries(await shop(seed, ctx))) total[name] = (total[name] ?? 0) + times;
    } finally { ctx.destroy(); }
  }
  // Every kind of event has really happened.
  expect(Object.entries(total).filter(([, times]) => times < 8)).toEqual([]);
}, 120_000);

/**
 * The busy life of a shop with 30 products: everything that can come in, go
 * out and go wrong, in any order. Next to it a simple picture of the truth,
 * kept without asking the program: what is on the shelf, and what was lost.
 * At the end the stock check has to show exactly what was lost, and nothing else.
 */
import { createTestContext, type TestContext } from '../helpers/test-db';
import { ADMIN, cartLine, createTill } from '../helpers/till';
import { todayLocalISO } from '@core/common/dates';
import type { StockMovementKind, UserPublic } from '@core/types/models';

const PRODUCTS = 30;
const STEPS = 650;
const boss = { role: 'admin', permissions_json: null } as UserPublic;
const MOVED = ['entered', 'bought', 'sold', 'returned', 'damaged', 'expired', 'found', 'corrected'] as const;

/** Something that can still be put right, with its units. `counted`: the stock was set by a count since. */
interface Entry { id: number; units: number; counted: boolean }
interface Truth {
  id: number;
  cf: number;
  shelf: number;
  /** What the program should say is there. */
  books: number;
  moved: Record<typeof MOVED[number], number>;
  /** Stolen or broken without a word. `known`: the last count was right, and has shown it. */
  lost: number;
  known: boolean;
  /** Invoices that say another number than what came, with the pack size they were entered in. */
  wrongLines: Array<Entry & { purchaseId: number; came: number; cf: number }>;
  sales: Entry[];
  /** Sales that were saved twice. */
  doubled: Entry[];
  reports: Array<Entry & { kind: 'damaged' | 'expired' }>;
  /** Goods that came and are sold already, but their invoice isn't entered yet. */
  noInvoiceYet: number[];
  /** Until a count after that invoice. With another mistake in the same product meanwhile, nobody could tell the two apart. */
  early: boolean;
}

let ctx: TestContext;
beforeEach(async () => { jest.spyOn(console, 'log').mockImplementation(() => undefined); ctx = await createTestContext(); });
afterEach(() => { ctx.destroy(); jest.restoreAllMocks(); });

it.each([20261225, 5, 9])('shows what was lost in a busy life, and nothing else (%i)', async (seed) => {
  let state = seed;
  const random = (n: number) => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return Math.floor((state / 2 ** 32) * n); };
  const pick = <T,>(list: T[]): T => list[random(list.length)];
  const s = ctx.services;
  const till = createTill(ctx);
  const db = ctx.repos.base.db;
  const done: Record<string, number> = {};
  /** What happened to each product, to read when something doesn't add up. */
  const stories = new Map<number, string[]>();
  const storyOf = (p: Truth) => `Product ${p.id}:\n${(stories.get(p.id) ?? []).join('\n')}`;
  const note = (p: Truth, what: string) => stories.set(p.id, [...stories.get(p.id) ?? [], `${what}: ${p.shelf} there, ${p.books} in the books, ${p.lost} lost`]);

  /** Between two steps, time goes by. */
  const wait = () => db.exec([
    ['transactions', 'created_at'], ['transactions', 'voided_at'], ['inventory_adjustments', 'created_at'], ['stock_entries', 'created_at'],
    ['purchase_items', 'created_at'], ['cycle_count_items', 'counted_at'], ['cycle_counts', 'completed_at'], ['product_merges', 'created_at'], ['product_merges', 'undone_at'],
  ].map(([table, column]) => `UPDATE ${table} SET ${column} = datetime(${column}, '-1 minute') WHERE ${column} IS NOT NULL;`).join('\n'));

  const onHand = (p: Truth) => (db.prepare('SELECT SUM(quantity_base) AS units FROM batches WHERE product_id = ?').get(p.id) as { units: number | null }).units ?? 0;

  const newProduct = async (cf: number): Promise<Truth> => {
    const { product } = await till.stock({ price: 1000, cost: 600, cf, batches: [] });
    return {
      id: product.id, cf, shelf: 0, books: 0, moved: { entered: 0, bought: 0, sold: 0, returned: 0, damaged: 0, expired: 0, found: 0, corrected: 0 },
      lost: 0, known: false, wrongLines: [], sales: [], doubled: [], reports: [], noInvoiceYet: [], early: false,
    };
  };
  let products: Truth[] = [];
  const add = (p: Truth, kind: typeof MOVED[number], units: number, { shelf = units, books = units } = {}) => {
    p.moved[kind] += units;
    p.shelf += shelf;
    p.books += books;
  };
  const batchWith = async (p: Truth, units: number) => {
    const batches = (await s.batch.getByProduct(p.id)).filter((b) => b.status === 'active' && b.quantity_base >= units);
    return batches.length ? pick(batches) : null;
  };
  const line = (p: Truth, units: number) => ({ product_id: p.id, quantity: units / p.cf, cost_per_parent: 600, selling_price_parent: 1000, expiry_date: `20${30 + random(40)}-05-31` });
  const invoice = async (p: Truth, units: number, over = {}) => {
    const { id } = await s.purchase.createPurchase({
      purchase_date: todayLocalISO(), total_amount: 0, payment_plan: { type: 'full', payment_method: 'cash' }, items: [line(p, units)], ...over,
    } as any, ADMIN);
    return id;
  };
  const sell = async (p: Truth, units: number) => (await till.sell([cartLine(p.id, { quantity: units, unit_type: 'child', unit_price: 1000 })])).sale.id;
  /** Counts these products. A wrong count is right about nothing. */
  const count = async (list: Truth[], shown: (p: Truth) => number) => {
    const { id } = await s.cycleCount.create({ name: 'Count' }, ADMIN);
    const { items } = await s.cycleCount.start(id, ADMIN, list.map((p) => p.id));
    for (const p of list) await s.cycleCount.recordCount(items!.find((i) => i.product_id === p.id)!.id, shown(p), ADMIN);
    await s.cycleCount.complete(id, { adjust: true }, ADMIN);
    for (const p of list) setTo(p, shown(p));
    return id;
  };
  const setTo = (p: Truth, units: number) => {
    p.books = units;
    if (p.noInvoiceYet.length === 0) p.early = false;
    p.known = units === p.shelf && p.noInvoiceYet.length + p.wrongLines.length + p.doubled.length === 0;
    for (const entry of [...p.wrongLines, ...p.sales, ...p.doubled, ...p.reports]) entry.counted = true;
  };
  /** After a count, the stock stays as it was counted when a record from before is put right. */
  const putRight = (p: Truth, kind: typeof MOVED[number], units: number, entry: Entry) => add(p, kind, units, { shelf: 0, books: entry.counted ? 0 : units });
  const toUnits = (p: Truth, ratio: number) => {
    // The packs are the same, but there is more in each. Sales keep the units they were made in, which the program corrects.
    p.moved.corrected = p.moved.corrected * ratio + (ratio - 1) * (p.moved.sold + p.moved.returned);
    for (const kind of ['entered', 'bought', 'damaged', 'expired', 'found'] as const) p.moved[kind] *= ratio;
    for (const key of ['cf', 'shelf', 'books', 'lost'] as const) p[key] *= ratio;
    p.noInvoiceYet = p.noInvoiceYet.map((units) => units * ratio);
    for (const entry of p.reports) entry.units *= ratio;
    for (const entry of p.wrongLines) for (const key of ['units', 'came', 'cf'] as const) entry[key] *= ratio;
  };
  const fixLine = async (p: Truth, wrong: Truth['wrongLines'][number]) => {
    if (wrong.came > 0) await s.purchase.updatePurchaseItem(wrong.id, { quantity_received: wrong.came / wrong.cf }, ADMIN);
    else if (random(2)) await s.purchase.deletePurchaseItem(wrong.id, ADMIN);
    else await s.purchase.deletePurchase(wrong.purchaseId, ADMIN, true);
    putRight(p, 'bought', wrong.came - wrong.units, wrong);
    p.wrongLines = p.wrongLines.filter((l) => l !== wrong);
  };
  const fixDoubled = async (p: Truth, twice: Entry) => {
    await s.transaction.voidTransaction(twice.id, 'Saved twice', ADMIN, false, 'admin', true);
    putRight(p, 'sold', twice.units, twice);
    p.doubled = p.doubled.filter((d) => d !== twice);
  };
  const enterInvoice = async (p: Truth) => {
    const units = p.noInvoiceYet.shift()!;
    await invoice(p, units);
    add(p, 'bought', units, { shelf: 0 });
  };

  /** Each step returns whether it could be done. Even numbers are found at the till, odd ones taken out by hand: nobody could tell the same number apart. */
  const actions: Record<string, (p: Truth) => Promise<unknown>> = {
    async enter(p) {
      const units = (1 + random(8)) * p.cf;
      const { undo_id } = await s.batch.create({ product_id: p.id, quantity_base: units, expiry_date: `20${30 + random(40)}-05-31`, cost_per_parent: 600, selling_price_parent: 1000 } as any, ADMIN);
      if (random(4) === 0) await s.batch.undo(undo_id, ADMIN);
      else add(p, 'entered', units);
    },
    async fromFile(p) {
      const units = 1 + random(30);
      const { name } = await s.product.getById(p.id);
      const [row] = await s.product.bulkCreate([{ product_id: p.id, name, quantity_base: units, cost_per_parent: 600, selling_price_parent: 1000, expiry_date: '2039-05-31' }] as any, ADMIN);
      expect(row).toMatchObject({ success: true });
      add(p, 'entered', units);
    },
    async buy(p) { const units = 1 + random(40); await invoice(p, units); add(p, 'bought', units); },
    async park(p) {
      const units = 1 + random(20);
      const id = await invoice(p, 0, { items: undefined, pending_items: [{ raw_data: JSON.stringify({ name: 'x', quantity: 1, costPerParent: 600 }) }] });
      const [parked] = await s.purchase.getPendingItems(id);
      await s.purchase.completePendingItem(parked.id, line(p, units) as any, ADMIN);
      add(p, 'bought', units);
    },
    async mistype(p) {
      const [units, came] = [(1 + random(6)) * p.cf, random(6) * p.cf];
      if (units === came || p.early) return false;
      const purchaseId = await invoice(p, units);
      add(p, 'bought', units, { shelf: came });
      p.wrongLines.push({ id: (await s.purchase.getItems(purchaseId))[0].id, purchaseId, units, came, cf: p.cf, counted: false });
      p.known = false;
    },
    async correctInvoice(p) { return p.wrongLines.length > 0 && await fixLine(p, pick(p.wrongLines)); },
    async sell(p) {
      const units = 1 + random(12);
      if (units > Math.min(p.shelf, p.books)) return false;
      p.sales.push({ id: await sell(p, units), units, counted: false });
      add(p, 'sold', -units);
    },
    async sellTwice(p) {
      const units = 1 + random(4);
      if (2 * units > p.books || units > p.shelf || p.early) return false;
      p.sales.push({ id: await sell(p, units), units, counted: false });
      p.doubled.push({ id: await sell(p, units), units, counted: false });
      add(p, 'sold', -2 * units, { shelf: -units });
      p.known = false;
    },
    async removeDoubled(p) { return p.doubled.length > 0 && await fixDoubled(p, pick(p.doubled)); },
    async cancelSale(p) {
      if (!p.sales.length) return false;
      const sale = pick(p.sales);
      await s.transaction.voidTransaction(sale.id, 'x', ADMIN, false, 'admin');
      p.sales = p.sales.filter((x) => x !== sale);
      add(p, 'sold', sale.units);
    },
    async giveBack(p) {
      if (!p.sales.length) return false;
      const sale = pick(p.sales);
      const { batch_id, quantity_base } = pick((await s.transaction.getById(sale.id)).items!);
      const units = 1 + random(quantity_base);
      await till.giveBack(sale.id, batch_id, units);
      p.sales = p.sales.filter((x) => x !== sale);
      add(p, 'returned', units);
    },
    async report(p) {
      const units = 1 + random(4);
      const batch = await batchWith(p, units);
      if (!batch || units > p.shelf) return false;
      const kind = random(2) ? 'damaged' : 'expired';
      const { undo_id } = await s.batch.reportDamage(batch.id, units, 'x', kind === 'damaged' ? 'damage' : 'expiry', ADMIN);
      if (random(5) === 0) return await s.batch.undo(undo_id, ADMIN);
      p.reports.push({ id: (await s.batch.getAdjustments({ product_id: p.id })).data[0].id, units, kind, counted: false });
      add(p, kind, -units);
    },
    async takeReportBack(p) {
      const report = p.reports.find((r) => !r.counted);
      if (!report) return false;
      await s.batch.reverseAdjustment(report.id, ADMIN);
      p.reports = p.reports.filter((r) => r !== report);
      add(p, report.kind, report.units);
    },
    async giveAway(p) {
      const units = 1 + 2 * random(3);
      const batch = await batchWith(p, units);
      if (!batch || units > p.shelf) return false;
      await s.batch.update(batch.id, { quantity_base: batch.quantity_base - units, reason: 'Given to the clinic', version: batch.version } as any, ADMIN);
      add(p, 'corrected', -units);
    },
    async steal(p) {
      const units = 1 + random(3);
      if (units > p.shelf) return false;
      p.shelf -= units;
      p.lost += units;
      p.known = false;
    },
    async count(p) { await count([...new Set([p, pick(products), pick(products)])], (x) => x.shelf); },
    async countWrong(p) {
      if (p.early) return false;
      const wrong = Math.max(0, p.shelf + pick([-3, -1, 2, 5]));
      const id = await count([p], () => wrong);
      if (random(3)) return;
      // Opened again, and counted right.
      await s.cycleCount.reopen(id, ADMIN, 'admin');
      if (random(2)) await s.cycleCount.recordCount((await s.cycleCount.getById(id)).items![0].id, p.shelf, ADMIN);
      await s.cycleCount.complete(id, { adjust: true }, ADMIN);
      setTo(p, (await s.batch.getByProduct(p.id)).reduce((sum, b) => sum + b.quantity_base, 0));
      expect([wrong, p.shelf]).toContain(p.books);
    },
    async turnsUp(p) {
      if (!p.known || p.lost === 0) return false;
      const units = 1 + random(p.lost);
      const [batch] = await s.batch.getByProduct(p.id);
      if (random(2) && batch) {
        await s.batch.update(batch.id, { quantity_base: batch.quantity_base + units, reason: 'Behind the shelf', version: batch.version } as any, ADMIN);
        add(p, 'corrected', units);
      } else {
        await s.batch.addFound(p.id, units, pick([null, `20${70 + random(9)}-05-31`]), ADMIN);
        add(p, 'found', units);
      }
      p.lost -= units;
    },
    async sellBeforeInvoice(p) {
      if (p.early || p.lost > 0 || p.wrongLines.length + p.doubled.length > 0) return false;
      const units = 2 * (1 + random(3));
      const came = units + random(20);
      p.shelf += came;
      p.noInvoiceYet.push(came);
      p.early = true;
      p.known = false;
      await s.batch.addFound(p.id, units, pick([null, `20${70 + random(9)}-05-31`]), ADMIN);
      add(p, 'found', units, { shelf: 0 });
      const saleId = await sell(p, units);
      p.sales.push({ id: saleId, units, counted: false });
      add(p, 'sold', -units);
    },
    async enterInvoice(p) { return p.noInvoiceYet.length > 0 && await enterInvoice(p); },
    async packSize(p) {
      if (p.cf > 12) return false;
      const packs = random(2) === 0 && p.doubled.length === 0; // sales keep their old units, so one that was saved twice would too
      await s.product.update(p.id, { conversion_factor: p.cf * 2, rescaleStock: packs ? 'keep_packs' : 'keep_units' } as any, ADMIN);
      if (packs) toUnits(p, 2);
      else p.cf *= 2;
    },
    async merge(p) {
      const other = products.find((x) => x !== p && x.cf === p.cf);
      if (!other || products.length < PRODUCTS - 8 || p.early || other.early) return false;
      const { id } = await s.productMerge.merge(p.id, other.id, {}, ADMIN);
      if (random(2)) return await s.productMerge.undo(id, ADMIN);
      for (const kind of MOVED) p.moved[kind] += other.moved[kind];
      for (const key of ['shelf', 'books', 'lost'] as const) p[key] += other[key];
      for (const key of ['sales', 'doubled'] as const) p[key].push(...other[key]);
      p.wrongLines.push(...other.wrongLines);
      p.reports.push(...other.reports);
      p.known &&= other.known;
      products = products.filter((x) => x !== other);
    },
  };

  const compare = async (isEnd: boolean) => {
    const rows = new Map((await s.stockCheck.getAll(365, boss)).map((row) => [row.product_id, row]));
    for (const p of products) {
      const row = rows.get(p.id)!;
      try {
        expect({ on_hand: row.on_hand, unexplained: row.unexplained }).toEqual({ on_hand: p.books, unexplained: 0 });
        // The columns of the ledger add up to what there should be.
        expect(row.came_in - row.sold + row.came_back + row.adjusted).toBe(row.on_hand - row.difference - row.unexplained);
        if (!isEnd) continue;
        const { movements, ...details } = await s.stockCheck.getOne(p.id, 365, boss);
        expect({ shelf: details.on_hand, lost: 0 - details.difference }).toEqual({ shelf: p.shelf, lost: p.lost });
        const moved = Object.fromEntries(movements.map((m) => [m.kind, m.units])) as Record<StockMovementKind, number>;
        expect(Object.fromEntries(MOVED.map((kind) => [kind, moved[kind] ?? 0]))).toEqual(p.moved);
        expect(movements.reduce((sum, m) => sum + m.units, 0)).toBe(details.on_hand + p.lost);
        const { entered = 0, bought = 0, sold = 0, returned = 0, ...others } = moved;
        expect([row.sold, row.came_back]).toEqual([0 - sold, returned]);
        expect(row.came_in + row.adjusted).toBe(entered + bought + Object.values(others).reduce((sum, units) => sum + units, 0));
      } catch (err) {
        const found = (await ctx.repos.stockCheck.getFindings(p.id)).map((f) => `${f.at} ${f.kind} ${f.units}${f.invoiced_at ? `, invoice ${f.invoiced_at}` : ''}`);
        throw new Error(`${(err as Error).message}\n${storyOf(p)}\n${found.join('\n')}`);
      }
    }
  };

  const factors = [1, 1, 3, 5, 10];
  for (let i = 0; i < PRODUCTS; i++) {
    const p = await newProduct(pick(factors));
    products.push(p);
    await actions.enter(p);
    if (p.books === 0) await actions.buy(p);
  }
  // Selling and buying more often than anything else.
  const often: Record<string, number> = { sell: 7, count: 4, sellBeforeInvoice: 4, enterInvoice: 5, correctInvoice: 4, buy: 3, steal: 3, turnsUp: 3, mistype: 3, report: 3, takeReportBack: 3, enter: 2, removeDoubled: 3 };
  const names = Object.keys(actions).flatMap((name) => Array<string>(often[name] ?? 1).fill(name));
  for (let step = 1; step <= STEPS; step++) {
    const [name, p] = [pick(names), pick(products)];
    wait();
    try {
      if (await actions[name](p) === false) continue;
      done[name] = (done[name] ?? 0) + 1;
      note(p, name);
      if (onHand(p) !== p.books) throw new Error(`The program says ${onHand(p)}`);
    } catch (err: any) {
      // A person at the counter gets this message, and nothing has happened.
      if (err.statusCode !== 422) throw new Error(`${name}\n${err.stack}\n${storyOf(p)}`);
    }
    if (step % 50 === 0) await compare(false);
  }

  // The last evening: every invoice is entered, everything is counted, and what was wrong is put right.
  for (const p of products) while (p.noInvoiceYet.length > 0) { wait(); await enterInvoice(p); }
  wait();
  await count(products, (p) => p.shelf);
  wait();
  for (const p of products) {
    for (const wrong of [...p.wrongLines]) await fixLine(p, wrong);
    for (const twice of [...p.doubled]) await fixDoubled(p, twice);
  }
  await compare(true);
  expect(Object.keys(actions).filter((name) => !done[name])).toEqual([]);
  expect(products.filter((p) => p.lost > 0).length).toBeGreaterThan(3);
}, 60_000);

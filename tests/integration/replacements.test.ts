/** Sold out: what the shop has with the same active ingredient. */
import { createTestContext, type TestContext } from '../helpers/test-db';
import { createTill, cartLine } from '../helpers/till';

let ctx: TestContext;
const ids = new Map<string, number>();

async function product(name: string, generic_name: string | null, stock = 0) {
  const { id } = await ctx.services.product.create({ name, generic_name: generic_name ?? undefined }, 1);
  ids.set(name, id);
  if (stock) await ctx.services.batch.create({ product_id: id, expiry_date: '2099-01-31', quantity_base: stock, cost_per_parent: 100, selling_price_parent: 150 }, 1);
  return id;
}
const instead = async (name: string) => (await ctx.services.product.getReplacements(ids.get(name)!)).map((p) => p.name);

beforeEach(async () => {
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  ctx = await createTestContext();
  await product('Ventolin Inhaler 100mcg', 'Fenoterol');
  await product('Butalin Syrup 2mg/5ml', 'fenoterol ', 5);
  await product('Asmalin Inhaler 200mcg', 'FENOTEROL HBr', 5);
  await product('Salbu Inhaler 100mcg', 'Fenoterol + Ipratropium', 5);
  await product('Airomir Inhaler 100mcg', 'Fenoterol', 5);
  await product('Buventol Inhaler 100mcg', 'Fenoterol');
});
afterEach(() => { ctx.destroy(); jest.restoreAllMocks(); });

it('lists what is in stock: the same form first, then the same strength', async () => {
  expect(await instead('Ventolin Inhaler 100mcg')).toEqual(['Airomir Inhaler 100mcg', 'Asmalin Inhaler 200mcg', 'Butalin Syrup 2mg/5ml']);
});

it('puts what is sold more first among equals', async () => {
  await product('Zedalin Inhaler 100mcg', 'Fenoterol', 5);
  const till = createTill(ctx);
  await till.sell([cartLine(ids.get('Zedalin Inhaler 100mcg')!, { unit_price: 150, conversion_factor: 1 })]);
  const found = await ctx.services.product.getReplacements(ids.get('Ventolin Inhaler 100mcg')!);
  expect(found.slice(0, 2).map((p) => p.name)).toEqual(['Zedalin Inhaler 100mcg', 'Airomir Inhaler 100mcg']);
  expect(found[0]).toMatchObject({ total_stock_base: 4, selling_price: 150, usual_unit: 'parent' });
});

it('knows the same ingredients in another order, and not half of them', async () => {
  await product('Augmentin 1g Tablets', 'Amoxicillin 875mg + Clavulanic acid 125mg');
  await product('Curam 1g Tablets', 'clavulanic acid/amoxicillin', 3);
  await product('Amoxil 1g Tablets', 'Amoxicillin', 3);
  expect(await instead('Augmentin 1g Tablets')).toEqual(['Curam 1g Tablets']);
});

it('says nothing when the active ingredient isn’t known', async () => {
  await product('Mystery', null);
  await product('Riddle', null, 5);
  expect(await instead('Mystery')).toEqual([]);
});

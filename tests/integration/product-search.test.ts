/** The search of the till and the product list, on a real database. */
import { createTestContext, type TestContext } from '../helpers/test-db';
import { ADMIN, cartLine, createTill } from '../helpers/till';
import type { Product } from '@core/types/models';

let ctx: TestContext;
let till: ReturnType<typeof createTill>;
const products = () => ctx.services.product;
const names = (found: { data: Product[] }) => found.data.map((p) => p.name);
const add = (name: string, over: object = {}) => products().create({ name, parent_unit: 'Box', child_unit: 'Strip', conversion_factor: 10, min_stock_level: 0, ...over } as any, ADMIN);

beforeEach(async () => {
  ctx = await createTestContext();
  till = createTill(ctx);
  ctx.repos.base.db.exec('UPDATE products SET is_active = 0'); // only what a test makes is on sale
});
afterEach(() => ctx.destroy());

/** A product with stock, sold `times` times. */
async function sold(name: string, times: number, unit_type: 'parent' | 'child' = 'parent') {
  const { product } = await till.stock({ price: 1000, cf: 10 });
  await products().update(product.id, { name }, ADMIN);
  for (let i = 0; i < times; i++) await till.sell([cartLine(product.id, { unit_type, unit_price: unit_type === 'parent' ? 1000 : 100, conversion_factor: 10 })]);
  return product.id;
}

it('finds a misspelled name, and says that it is a guess', async () => {
  await add('Amoxicillin 500mg Capsules');
  await add('Aspirin 100mg Tablets');
  const found = await products().getList({ search: 'amoxcilin' });
  expect({ how: found.how, names: names(found), total: found.total }).toEqual({ how: 'similar', names: ['Amoxicillin 500mg Capsules'], total: 1 });
  expect((await products().search('500 amox')).map((p) => p.name)).toEqual(['Amoxicillin 500mg Capsules']);
  expect((await products().getAll('aspirin')).map((p) => p.name)).toEqual(['Aspirin 100mg Tablets']);
});

it('sees a new, a renamed and a deleted product at once', async () => {
  const { id } = await add('Panadol');
  expect(names(await products().getList({ search: 'panadol' }))).toEqual(['Panadol']);
  await products().update(id, { name: 'Calpol' }, ADMIN);
  await add('Panadol Extra');
  expect(names(await products().getList({ search: 'panadol' }))).toEqual(['Panadol Extra']);
  expect(names(await products().getList({ search: 'calpol' }))).toEqual(['Calpol']);
  await products().delete(id, ADMIN);
  expect(await products().getList({ search: 'calpol' })).toMatchObject({ data: [], total: 0, totalPages: 1 });
});

it('gives the found ones page by page, those of a category only when asked', async () => {
  const { id: category_id } = await ctx.services.category.create('Vitamins', ADMIN);
  for (let i = 1; i <= 7; i++) await add(`Vitamin C ${i}00mg`, i > 4 ? { category_id } : {});
  const first = await products().getList({ search: 'vitamin', limit: 3 });
  const last = await products().getList({ search: 'vitamin', limit: 3, page: 3 });
  expect(first).toMatchObject({ total: 7, page: 1, limit: 3, totalPages: 3 });
  expect([...names(first), ...names(last)]).toEqual(['Vitamin C 100mg', 'Vitamin C 200mg', 'Vitamin C 300mg', 'Vitamin C 700mg']);
  expect(names(await products().getList({ search: 'vitamin', category_id }))).toEqual(['Vitamin C 500mg', 'Vitamin C 600mg', 'Vitamin C 700mg']);
});

it('keeps the order somebody chose in the list', async () => {
  for (const name of ['Zinc B', 'Zinc A', 'Zinc C']) await add(name);
  expect(names(await products().getList({ search: 'zinc' }))).toEqual(['Zinc A', 'Zinc B', 'Zinc C']);
  expect(names(await products().getList({ search: 'zinc', sort_by: 'name', sort_dir: 'desc' }))).toEqual(['Zinc C', 'Zinc B', 'Zinc A']);
  expect(names(await products().getList({ search: 'zinc', sort_by: 'created_at', sort_dir: 'desc' }))).toEqual(['Zinc C', 'Zinc A', 'Zinc B']);
});

it('puts first what is sold most, and knows in which unit', async () => {
  await ctx.services.shift.open(ADMIN, 0);
  await sold('Cough Syrup A', 1);
  await sold('Cough Syrup B', 3, 'child');
  await add('Cough Syrup C');
  expect((await products().getList({ search: 'cough' })).data.map((p) => [p.name, p.usual_unit])).toEqual([
    ['Cough Syrup B', 'child'], ['Cough Syrup A', 'parent'], ['Cough Syrup C', 'parent'],
  ]);
  expect(names(await products().getList({ sort_by: 'sold' }))).toEqual(['Cough Syrup B', 'Cough Syrup A', 'Cough Syrup C']);
});

it('reads the sales once, not for every key', async () => {
  await add('Zinc');
  const read = jest.spyOn(ctx.repos.product, 'getSoldSince');
  for (const text of ['z', 'zi', 'zin']) await products().getList({ search: text });
  expect(read).toHaveBeenCalledTimes(1);
});

it('a scanned barcode comes with the usual unit', async () => {
  await ctx.services.shift.open(ADMIN, 0);
  const id = await sold('Strips only', 1, 'child');
  await products().update(id, { barcode: '6001' }, ADMIN);
  expect(await products().findByBarcode('6001')).toMatchObject({ id, usual_unit: 'child', total_stock_base: 99_999 });
  expect(await products().findByBarcode('6002')).toBeUndefined();
});

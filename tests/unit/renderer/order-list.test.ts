import type { NeededItem, Product } from '@/api/types';
import { findProducts, listMessage, listPage } from '@/components/purchases/order-list';
import { fileNameFrom } from '@core/common/file-name';

const product = (id: number, name: string, values: Partial<Product> = {}) => ({ id, name, total_stock_base: 50, ...values }) as Product;
const shop = [
  product(1, 'Amoxicillin 500mg Capsules', { barcode: '6001234567890' }), product(2, 'Amoxicillin 250mg Syrup', { total_stock_base: 0 }),
  product(3, 'Co-Amoxicillin 625'), product(4, 'Panadol Extra', { generic_name: 'Paracetamol', other_names: 'Panadol Red\n111222333' }), product(5, 'باندول'),
];
const find = (text: string, listed: number[] = [], limit = 6) => findProducts(shop, text, new Set(listed), limit).map((p) => p.id);
const t = (text: string, values: Record<string, unknown> = {}) => text.replace(/\{\{(\w+)\}\}/g, (_, name) => String(values[name]));
const needed = (values: Partial<NeededItem>) => ({ name: 'Panadol', quantity: null, unit: 'parent', parent_unit: 'Box', child_unit: 'Strip', ...values }) as NeededItem;

describe('finding what is needed', () => {
  it('takes the words in any order, and names that start like it first', () => {
    expect(find('500 amox')).toEqual([1]);
    expect(find('amox')).toEqual([2, 1, 3]);
    expect(find('amox', [], 2)).toEqual([2, 1]);
    expect(find('a')).toEqual([]);
  });

  it('puts what is on the list already before the others', () => {
    expect(find('amox', [1])).toEqual([1, 2, 3]);
  });

  it('knows the substance, merged names, and scanned codes', () => {
    expect(find('paracet')).toEqual([4]);
    expect(find('panadol red')).toEqual([4]);
    expect(find('6001234567890')).toEqual([1]);
    expect(find('6001234567899')).toEqual([]);
  });

  it('reads a text typed with the other keyboard', () => {
    expect(find('fhk]')).toEqual([5]);
  });
});

describe('the list for the suppliers', () => {
  const items = [needed({ quantity: 20 }), needed({ name: 'Voltaren <gel>', quantity: 3, unit: 'child' }), needed({ name: 'Insulin' })];

  it('has the numbers of the screen, and no amount that nobody decided', () => {
    expect(listMessage(items, t)).toBe('Hello, which of these do you have?\n\n1. Panadol: 20 Box\n2. Voltaren <gel>: 3 Strip\n3. Insulin');
  });

  it('comes on paper with names as text', () => {
    const page = listPage(items, { name: 'My shop' } as never, '2026-12-24', t).source;
    expect(page).toContain('Voltaren &lt;gel&gt;');
    expect(page).toContain('24/12/2026');
  });

  it('gets a file name that Windows takes', () => {
    expect(fileNameFrom('النواقص 24/12/2026')).toBe('النواقص 24 12 2026');
    expect(fileNameFrom('a:b*?. ')).toBe('a b');
    expect(fileNameFrom('///')).toBe('PharmaSys');
  });
});

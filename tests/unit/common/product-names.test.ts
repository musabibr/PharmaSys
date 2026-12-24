import { difference, findLookAlikes, hasBarcode, likeness, lookAlikeFinder, markDifference } from '@core/common/product-names';

describe('two names look like one product', () => {
  it.each([
    ['Amoxicillin 500mg Capsules Hikma', 'Amoxicillin 500 mg Capsules Hikma', 'space'],
    ['Paracetamol 500mg Tablets Ami-Pharma', 'PARACETAMOL 500MG tablets AmiPharma', 'space'],
    ['Omeprazole 20mg Capsules Azal', 'Omeprazole 20mg Caps Azal', 'short'],
    ['Paracetamol 500mg Tablets', 'Paracetamol Tab. 500mg', 'short'],
    ['Panadol Extra 500', 'Panadol Extra 500mg', 'short'],
    ['Hikma Amoxicillin 500mg', 'Amoxicillin 500mg Hikma', 'short'],
    ['Paracetamol 500mg Tablets Amipharma', 'Paracetmol 500mg Tablets Amipharma', 'letter'],
    ['Losartan 50mg', 'Losartna 50 mg', 'letter'],
    ['Brufen', 'Brofen', 'letter'],
    ['Vitamin C 1,000mg', 'Vitamin C 1000 mg', 'space'],
    ['Augmentin 500/125mg', 'Augmentin 500mg/125mg', 'short'],
    ['Panadol 30 tabs', 'Panadol 30tabs', 'space'],
    ['Eltroxin 50mcg', 'Eltroxin 50 µg', 'short'],
    ['أموكسيسيلين ٥٠٠ أقراص', 'اموكسيسيلين 500 اقراص', 'space'],
    ['بنادول أقراص', 'بنادول Tablets', 'short'],
    ['Losartan 50mg Tablets Azal', 'Losartan 50mg Tablts Azal', 'short'],
    ['Amoxil 250mg Suspension', 'Amoxil 250mg Suspention', 'short'],
  ])('"%s" and "%s": %s', (a, b, reason) => {
    expect(likeness(a, b)).toBe(reason);
    expect(likeness(b, a)).toBe(reason);
  });

  it.each([
    ['Amoxicillin 250mg Capsules', 'Amoxicillin 500mg Capsules'],
    ['Amoxicillin 500mg Capsules', 'Amoxicillin 500mg Syrup'],
    ['Amoxicillin 500mg Hikma', 'Amoxicillin 500mg Azal'],
    ['Panadol', 'Panadol Extra'],
    ['Vitamin B', 'Vitamin C'],
    ['Vitamin B1', 'Vitamin B6'],
    ['Digoxin 1mg', 'Digoxin 1g'],
    ['Zinc', 'Zins'], // too short to tell
    ['Prednisone 5mg', 'Prednisolone 5mg'],
    ['Paracetmol 500mg Tablets Amifarma', 'Paracetamol 500mg Tablets Amipharma'],
    ['500mg', '500 mg'],
    ['Motion', 'Lotion'],
    ['Panadol Tablets', 'Panadol Capsuls'],
    ['Brufen', 'Panadol'],
  ])('"%s" and "%s" do not', (a, b) => {
    expect(likeness(a, b)).toBeNull();
    expect(likeness(b, a)).toBeNull();
  });
});

it('says why a similar name is another product', () => {
  const amoxicillin = 'Amoxicillin 500mg Capsules Hikma';
  expect(difference('Amoxicillin 250mg Capsules Hikma', amoxicillin)).toBe('strength');
  expect(difference('Amoxicillin 500mg Syrup Hikma', amoxicillin)).toBe('form');
  expect(difference('Amoxicillin 500mg Capsules Azal', amoxicillin)).toBe('company');
  expect(difference('Amoxicillin 250mg Syrup Azal', amoxicillin)).toBeNull();
  expect(difference('Losartan 50mg', amoxicillin)).toBeNull();
});

describe('pairs among all products', () => {
  const list = (...names: string[]) => names.map((name, i) => ({ id: i + 1, name, barcode: null as string | null }));

  it('are found once each, also three of a kind', () => {
    const products = list('Panadol 500mg', 'Losartan 50mg', 'Panadol 500 mg', 'PANADOL 500', 'Losartan 100mg');
    expect(findLookAlikes(products).map(({ first, second, reason }) => [first.id, second.id, reason]))
      .toEqual([[1, 3, 'space'], [1, 4, 'short'], [3, 4, 'short']]);
  });
  it('and those with the same barcode, whatever they are called', () => {
    const products = list('Panadol 500mg', 'Paracetamol GSK', 'Panadol 500 mg');
    products[0].barcode = products[1].barcode = products[2].barcode = '622';
    expect(findLookAlikes(products).map(({ first, second, reason }) => [first.id, second.id, reason]))
      .toEqual([[1, 2, 'barcode'], [1, 3, 'space'], [2, 3, 'barcode']]);
  });
  it('in thousands of products quickly', () => {
    const syllables = ['am', 'ox', 'ci', 'pro', 'lin', 'za', 'met', 'do', 'ral', 've', 'tin', 'fen'];
    const products = list(...Array.from({ length: 5000 }, (_, i) =>
      `${syllables[i % 12]}${syllables[(i * 7) % 12]}${syllables[Math.floor(i / 12) % 12]}${syllables[Math.floor(i / 144) % 12]} ${(i % 9) * 50 + 50}mg Tablets`));
    products[4999].name = 'Paracetamol 500 mg Tab Hikma';
    products[17].name = 'Paracetamol 500mg Tablets Hikma';
    const started = Date.now();
    const pairs = findLookAlikes(products);
    expect(Date.now() - started).toBeLessThan(2000);
    expect(pairs.some(({ first, second }) => first.id === 18 && second.id === 5000)).toBe(true);
    const finder = lookAlikeFinder(products);
    expect(pairs.every(({ first, second }) => finder(first.name).some(({ product }) => product.id === second.id))).toBe(true);
  });

  it('and again after some have changed, with the same result as from the beginning', () => {
    const names = ['Zinc 20mg Tab', 'Zinc 20 mg Tablets', 'Zincc 20mg Tab', 'Amoxicillin Hikma', 'Amoxicilin Hikma', 'Amoxicillin  Hikma', 'Panadol Extra', 'Panadol-Extra', 'Brufen', 'Brofen'];
    let state = 7;
    const pick = (count: number) => { state = (state * 1103515245 + 12345) & 0x7fffffff; return Math.floor((state / 0x7fffffff) * count); };
    let earlier = { products: [] as ReturnType<typeof list>, pairs: [] as ReturnType<typeof findLookAlikes> };
    let products = list(...names, ...names.map((name) => `${name} 2`));
    for (let round = 0; round < 60; round++) {
      const pairs = findLookAlikes(products, earlier as any);
      expect(pairs).toEqual(findLookAlikes(products));
      earlier = { products, pairs };
      products = products.map((p) => ({ ...p })).filter(() => pick(25) > 0);
      for (let i = pick(4); i > 0; i--) Object.assign(products[pick(products.length)], { name: `${names[pick(10)]}${pick(2) ? '' : ' 2'}`, barcode: pick(2) ? '622' : null });
      if (pick(2)) products.splice(pick(products.length), 0, { id: 100 + round, name: names[pick(10)], barcode: null });
    }
    expect(findLookAlikes(products, { products, pairs: earlier.pairs } as any)).toBe(earlier.pairs); // nothing has changed
  });
});

it('shows where the names differ', () => {
  expect(markDifference('Panadol 500 mg', 'Panadol 500mg')).toEqual(['Panadol 500', ' ', 'mg']);
  expect(markDifference('Panadol 500mg', 'Panadol 500 mg')).toEqual(['Panadol 500', '', 'mg']);
  expect(markDifference('Brufen', 'Brofen')).toEqual(['Br', 'u', 'fen']);
  expect(markDifference('aa', 'aaa')).toEqual(['aa', '', '']);
});

it('a merged product is found by its old barcodes', () => {
  const product = { barcode: ' 111 ', other_names: 'Panadl\n222' };
  expect(['111', '222', 'Panadl', '333', ''].map((code) => hasBarcode(product, code))).toEqual([true, true, true, false, false]);
});

/** Finding a product although it was typed in a hurry, half in Arabic, or with a mistake. */
import { ingredientsOf, searchProducts, soundOf } from '@core/common/product-search';

const SHELF = [
  { name: 'Amoxicillin 500mg Capsules (GSK)', generic_name: 'Amoxicillin', barcode: '6221155001234' },
  { name: 'Amoxicillin 250mg/5ml Suspension', generic_name: 'Amoxicillin' },
  { name: 'Augmentin 1g Tablets', generic_name: 'Amoxicillin + Clavulanic acid' },
  { name: 'Curam 625mg Tablets', generic_name: 'Clavulanic Acid + Amoxicillin' },
  { name: 'Panadol Extra Tablets', generic_name: 'Paracetamol + Caffeine' },
  { name: 'Paracetamol 500mg Tablets', generic_name: 'Paracetamol' },
  { name: 'Omeprazole 20mg Capsules', generic_name: 'Omeprazole' },
  { name: 'Ventolin Inhaler', generic_name: 'Salbutamol' },
  { name: 'Metronidazole 500mg Tablets', generic_name: 'Metronidazole' },
  { name: 'Metformin 1000mg Tablets', generic_name: 'Metformin' },
  { name: 'Co-trimoxazole 480mg Tablets', generic_name: 'Sulfamethoxazole + Trimethoprim' },
  { name: 'Glucose 5% 500ml', generic_name: 'Dextrose' },
  { name: 'Saline 0.9% 500ml', generic_name: 'Sodium chloride' },
  { name: 'Ciprofloxacin 500mg Tablets', generic_name: 'Ciprofloxacin' },
  { name: 'Spironolactone 25mg Tablets', generic_name: 'Spironolactone' },
  { name: 'بنادول أدفانس', generic_name: 'Paracetamol' },
  { name: 'Vitamin C 1000mg Effervescent', generic_name: 'Ascorbic acid' },
  { name: 'Vitamin D 1000 IU', generic_name: 'Cholecalciferol' },
  { name: 'Elastic Bandage 10cm' },
  { name: 'Gauze 100s' },
].map((product, id) => ({ id, barcode: null, ...product }));

const search = (text: string) => {
  const { how, products } = searchProducts(SHELF, text);
  return { how, names: products.map((p) => p.name) };
};

it.each([
  ['words in any order', '500 amox', 'Amoxicillin 500mg Capsules (GSK)'],
  ['a letter left out', 'amoxcilin', 'Amoxicillin 250mg/5ml Suspension'],
  ['two letters swapped', 'metrondiazole', 'Metronidazole 500mg Tablets'],
  ['a wrong letter', 'omeprasole', 'Omeprazole 20mg Capsules'],
  ['a name by its sound', 'sibrofloksasin', 'Ciprofloxacin 500mg Tablets'],
  ['a name by its sound, in Arabic', 'أموكسيسيلين', 'Amoxicillin 250mg/5ml Suspension'],
  ['the Arabic short form', 'سيبرو', 'Ciprofloxacin 500mg Tablets'],
  ['the keyboard still in Arabic', 'شةخء 500', 'Amoxicillin 500mg Capsules (GSK)'],
  ['the keyboard still in English', 'fkh],g', 'بنادول أدفانس'],
  ['an Arabic name written another way', 'بنادول ادفانس', 'بنادول أدفانس'],
  ['a short form of the medicine', 'amox susp', 'Amoxicillin 250mg/5ml Suspension'],
  ['what others call it', 'ventolin spray', 'Ventolin Inhaler'],
  ['the same strength in the other unit', 'metformin 1g', 'Metformin 1000mg Tablets'],
  ['the other unit, the other way round', 'augmentin 1000 mg', 'Augmentin 1g Tablets'],
  ['a name without its hyphen', 'cotrimoxazole', 'Co-trimoxazole 480mg Tablets'],
  ['a percentage', '0.9%', 'Saline 0.9% 500ml'],
  ['a letter as it is called', 'فيتامين سي', 'Vitamin C 1000mg Effervescent'],
  ['a letter as it is written', 'فيتامين ج', 'Vitamin C 1000mg Effervescent'],
  ['a part of the barcode', '001234', 'Amoxicillin 500mg Capsules (GSK)'],
  ['digits typed in Arabic', '٦٢٢١١٥٥٠٠١٢٣٤', 'Amoxicillin 500mg Capsules (GSK)'],
  ['the active ingredient', 'salbutamol', 'Ventolin Inhaler'],
])('finds a product by %s', (_what, typed, name) => {
  expect(search(typed).names[0]).toBe(name);
});

it('says when it is only a guess, so that Enter doesn’t sell the wrong medicine', () => {
  expect(search('amox 500').how).toBe('all');
  expect(search('amoxcilin').how).toBe('similar');
  expect(search('شةخء 500').how).toBe('all'); // what was typed is known, only the keyboard was wrong
  expect(search('ديكسا').how).toBe('similar'); // "dexa", and not "]d;sh" on the other keyboard
});

it('says when the shop has the medicine, but not in that strength', () => {
  expect(search('omeprazole 40')).toEqual({ how: 'other', names: ['Omeprazole 20mg Capsules'] });
  expect(search('metformin 500').names).toEqual(['Metformin 1000mg Tablets']); // not another medicine of 500mg
});

it('shows no guesses between the right ones', () => {
  expect(search('metro').names).toEqual(['Metronidazole 500mg Tablets']);
  expect(search('5%').names).toEqual(['Glucose 5% 500ml']);
  expect(search('سيبرو').names).not.toContain('Spironolactone 25mg Tablets');
  expect(search('panadl').names).toEqual(['Panadol Extra Tablets']); // a bandage sounds a little like it
});

it('finds nothing for what isn’t a name', () => {
  for (const text of ['', '  ', '\\', '%', '-', 'xyzzy', '12345']) expect(search(text).names).toEqual([]);
});

it('puts first what is sold more often, when two fit equally well', () => {
  const sold = (p: { name: string }) => (p.name.startsWith('Curam') ? 5 : 0);
  expect(searchProducts(SHELF, 'clavulanic', sold).products.map((p) => p.name)).toEqual(['Curam 625mg Tablets', 'Augmentin 1g Tablets']);
});

it('knows the same ingredients in another order', () => {
  const [, , augmentin, curam, panadol] = SHELF;
  expect(ingredientsOf(augmentin)).toBe(ingredientsOf(curam));
  expect(ingredientsOf(augmentin)).not.toBe(ingredientsOf(panadol));
  expect(ingredientsOf({ generic_name: 'Amoxicillin 500mg' })).toBe(ingredientsOf({ generic_name: 'amoxicillin' }));
  expect(ingredientsOf({ generic_name: null })).toBe('');
});

it('hears the same in both languages', () => {
  for (const [latin, arabic] of [['panadol', 'بنادول'], ['voltaren', 'فولتارين'], ['augmentin', 'اوجمنتين'], ['flagyl', 'فلاجيل']]) {
    expect(soundOf(latin)).toBe(soundOf(arabic));
  }
});

describe('the active ingredient', () => {
  const same = (a: string, b: string) => ingredientsOf({ generic_name: a }) === ingredientsOf({ generic_name: b });

  it.each([
    ['Salbutamol', 'SALBUTAMOL (sulphate)'],
    ['Amoxicillin 875mg + Clavulanic acid 125mg', 'clavulanic acid and amoxycillin'],
    ['Metformin HCl 500 mg', 'Metformin hydrochloride'],
    ['Atorvastatin calcium', 'atorvastatin'],
    ['باراسيتامول', 'بارَاسيتامول 500'],
  ])('"%s" is "%s"', (a, b) => expect(same(a, b)).toBe(true));

  it.each([
    ['Magnesium sulphate', 'Magnesium'],
    ['Sodium chloride 0.9%', 'Potassium chloride'],
    ['Calcium carbonate', 'Sodium carbonate'],
    ['Vitamin B12', 'Vitamin D3'],
    ['Penicillin V potassium', 'Penicillin G sodium'],
    ['Amoxicillin', 'Amoxicillin + Clavulanic acid'],
    ['Prednisone', 'Prednisolone'],
    ['Clotrimazole', 'Co-trimoxazole'],
  ])('"%s" is not "%s"', (a, b) => expect(same(a, b)).toBe(false));

  it('is empty when it isn’t known', () => {
    for (const generic_name of [null, undefined, '', ' - ', '500 mg']) expect(ingredientsOf({ generic_name })).toBe('');
  });
});

import i18n from '@/i18n';
import { formatQuantity, pageOf, storedUnit, UNIT_NAMES, unitLabel } from '@/lib/utils';

describe('formatQuantity', () => {
  it('shows boxes and strips', () => {
    expect(formatQuantity(13, 'Box', 'Strip', 10)).toBe('1 Box + 3 Strip');
    expect(formatQuantity(0, 'Box', 'Strip', 10)).toBe('0');
    expect(formatQuantity(5, 'Tube', '', 1)).toBe('5 Tube');
  });

  it('shows a shortage instead of "0"', () => {
    expect(formatQuantity(-60, 'Box', 'Strip', 10)).toBe('-6 Box');
    expect(formatQuantity(-13, 'Box', 'Strip', 10)).toBe('-(1 Box + 3 Strip)');
    expect(formatQuantity(-5, 'Tube', '', 1)).toBe('-5 Tube');
  });
});

it('stores a unit typed in English under its usual name', () => {
  expect(['box', 'STRIP', 'Kit', 'Large '].map(storedUnit)).toEqual(['Box', 'Strip', 'Kit', 'Large ']);
});

describe('units in Arabic', () => {
  beforeAll(() => i18n.changeLanguage('ar'));
  afterAll(() => i18n.changeLanguage('en'));

  it('have their Arabic name, however they were typed', () => {
    expect(['Box', 'box', 'BOXES', ' Box '].map((unit) => unitLabel(unit))).toEqual(Array(4).fill('صندوق'));
    expect(['Strip', 'stript', 'Bottl.', 'Pack', 'Unit'].map((unit) => unitLabel(unit))).toEqual(['شريط', 'شريط', 'زجاجة', 'عبوة', 'وحدة']);
    expect(formatQuantity(13, 'Box', 'Strip', 10)).toBe('1 صندوق + 3 شريط');
  });

  it('stay as typed when there is none', () => {
    expect(unitLabel('Kit')).toBe('Kit');
    expect(unitLabel('كرتونة كبيرة')).toBe('كرتونة كبيرة');
    expect(unitLabel('', 'box')).toBe('صندوق');
    expect(unitLabel(null)).toBe('');
  });

  it('are stored under one name in every language', () => {
    expect(['صندوق', ' شريط ', 'وحدة'].map(storedUnit)).toEqual(['Box', 'Strip', 'Unit']);
    expect(storedUnit('كرتونة كبيرة')).toBe('كرتونة كبيرة');
    expect(storedUnit('')).toBe('');
    // Every unit offered comes back as itself, or as one with the same name.
    for (const unit of UNIT_NAMES) expect(unitLabel(storedUnit(unitLabel(unit)))).toBe(unitLabel(unit));
  });

  it('never call a box anything else', () => {
    expect(['علبة', 'علبه', 'العلبة', 'علب'].map((unit) => unitLabel(unit))).toEqual(Array(4).fill('صندوق'));
  });
});

describe('pageOf', () => {
  const list = [1, 2, 3, 4, 5, 6, 7];

  it('gives the rows of a page, and where they start', () => {
    expect(pageOf(list, 1, 3)).toEqual({ rows: [1, 2, 3], first: 0, page: 1, pages: 3 });
    expect(pageOf(list, 3, 3)).toEqual({ rows: [7], first: 6, page: 3, pages: 3 });
  });

  it('shows the last page there is when the wanted one is gone', () => {
    expect(pageOf(list.slice(0, 6), 3, 3)).toMatchObject({ rows: [4, 5, 6], page: 2, pages: 2 });
    expect(pageOf(list, Infinity, 3).page).toBe(3);
    expect(pageOf([], 4, 3)).toEqual({ rows: [], first: 0, page: 1, pages: 1 });
  });
});

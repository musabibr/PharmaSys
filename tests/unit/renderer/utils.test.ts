import { formatQuantity, pageOf } from '@/lib/utils';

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

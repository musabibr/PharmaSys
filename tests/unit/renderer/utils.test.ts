import { formatQuantity } from '@/lib/utils';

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

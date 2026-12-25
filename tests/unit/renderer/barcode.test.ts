import { barcodeSvg, barWidths, PATTERNS } from '@/lib/barcode';

/** Reads the bars as a scanner does. */
function scan(widths: number[]): string {
  const values = Array.from({ length: (widths.length - 1) / 6 }, (_, i) => PATTERNS.indexOf(widths.slice(i * 6, i * 6 + 6).join('')));
  const [start, ...rest] = values.slice(0, -1);
  const check = rest.pop();
  expect([start, widths.slice(-7).join('')]).toEqual([105, '2331112']);
  expect(rest.reduce((sum, value, i) => sum + value * (i + 1), start) % 103).toBe(check);
  return rest.map((value) => String(value).padStart(2, '0')).join('');
}

describe('the barcode of a receipt', () => {
  it('is Code 128 for pairs of digits', () => {
    // Start C, 12, 34, check 82, stop.
    expect(barWidths('1234').join('')).toBe('211232' + '112232' + '131123' + '121241' + '2331112');
  });

  it('is read back as it was written', () => {
    const everyPair = Array.from({ length: 100 }, (_, i) => String(i).padStart(2, '0')).join('');
    for (const code of ['202612210014', '20261221010000', '000000000001', everyPair]) expect(scan(barWidths(code))).toBe(code);
  });

  it('has only patterns that Code 128 knows', () => {
    expect(new Set(PATTERNS).size).toBe(107);
    for (const pattern of PATTERNS.slice(0, 106)) {
      const widths = [...pattern].map(Number);
      const bars = widths[0] + widths[2] + widths[4];
      expect([pattern, widths.length, widths.reduce((a, b) => a + b), bars % 2]).toEqual([pattern, 6, 11, 0]);
    }
  });

  it('is drawn with bars of whole dots, and fits on the narrow paper', () => {
    const { source } = barcodeSvg('202612210014');
    expect(source).toMatch(/^<svg /);
    const width = Number(/width:([\d.]+)mm/.exec(source)![1]);
    const modules = Number(/viewBox="0 0 (\d+) 1"/.exec(source)![1]);
    expect(modules).toBe(101 + 20);
    expect(width / modules / (25.4 / 203)).toBeCloseTo(3, 2);
    expect(width).toBeLessThan(48);
    expect(Number(/width:([\d.]+)mm/.exec(barcodeSvg('20261221010000').source)![1])).toBeLessThan(48);
    // As many bars as there are, and the first one after the empty space a scanner needs.
    expect(source.match(/M/g)).toHaveLength((barWidths('202612210014').length + 1) / 2);
    expect(source).toContain('d="M10 0h2v1h-2z');
  });
});

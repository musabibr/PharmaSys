import { batchExpiry, NO_EXPIRY_SENTINEL, normalizeExpiry, TODAY_SQL, todayLocalISO, typedExpiry } from '@core/common/expiry';

describe('expiry clock helpers (audit F4)', () => {
  describe('TODAY_SQL', () => {
    it('is the localtime form of date(\'now\'), not the UTC default', () => {
      expect(TODAY_SQL).toBe("date('now','localtime')");
    });
  });

  describe('todayLocalISO', () => {
    it('returns today in YYYY-MM-DD, matching the local calendar date', () => {
      const now = new Date();
      const expected = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
      expect(todayLocalISO()).toBe(expected);
    });

    it('matches the YYYY-MM-DD shape', () => {
      expect(todayLocalISO()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    });
  });
});

describe('normalizeExpiry', () => {
  it.each([
    ['06/27', '2027-06-30'],
    ['6/2027', '2027-06-30'],
    ['06-27', '2027-06-30'],
    ['2027-06', '2027-06-30'],
    ['2027-06-01', '2027-06-30'],
    ['2027-06-15T00:00:00', '2027-06-30'],
    // Full dates as invoices print them, day first.
    ['31-12-2027', '2027-12-31'],
    ['2027.06.30', '2027-06-30'],
    ['05/06/2027', '2027-06-30'],
    ['05/06/27', '2027-06-30'],
    // Only June 15 is a real date here, so the order is clear.
    ['06/15/2027', '2027-06-30'],
    ['٠٦/٢٧', '2027-06-30'],
  ])('reads %s', (input, iso) => {
    expect(normalizeExpiry(input)).toBe(iso);
  });

  it.each(['13/27', 'Jun 2027', '2027', '31/31/2027', 'n/a', ''])('does not guess at "%s"', (input) => {
    expect(normalizeExpiry(input)).toBe('');
  });
});

describe('typedExpiry', () => {
  it.each([
    ['0', '0'], ['06', '06'], ['062', '06/2'], ['0628', '06/28'], ['06/28', '06/28'], ['062028', '06/2028'], ['06/20289', '06/2028'],
    ['6/28', '6/28'], ['06 - 28', '06/28'], ['٠٦٢٨', '06/28'], ['٠٦/٢٨', '06/28'], ['', ''], ['abc', ''],
  ])('%s becomes %s', (typed, shown) => expect(typedExpiry(typed)).toBe(shown));

  it.each(['0', '06', '06/2', '13/28', '00/28', '06/202'])('%s is not an expiry yet', (typed) => expect(normalizeExpiry(typed)).toBe(''));
});

describe('batchExpiry', () => {
  it('stores a blank expiry as "never expires"', () => {
    for (const blank of ['', '  ', null, undefined]) expect(batchExpiry(blank)).toBe(NO_EXPIRY_SENTINEL);
  });

  it('refuses text it cannot read, and says which product it is about', () => {
    expect(() => batchExpiry('13/27', 'Amoxil 500mg')).toThrow(/"13\/27".*"Amoxil 500mg"/);
  });
});

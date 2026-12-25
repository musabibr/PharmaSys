import { openFindings, type StockFinding } from '@core/common/stock-check';

const on = (day: string) => `2026-${day} 10:00:00`;
const count = (day: string, units: number): StockFinding => ({ kind: 'count', at: on(day), units });
const found = (day: string, units: number, invoiced: string | null = null): StockFinding => ({ kind: 'found', at: on(day), units: -units, invoiced_at: invoiced && on(invoiced) });
const byHand = (day: string, units: number): StockFinding => ({ kind: 'hand', at: on(day), units });
const unknown = (day: string, units: number, counted: string | null = null): StockFinding => ({ kind: 'unknown', at: on(day), units, counted_at: counted && on(counted) });
/** What is left, as "day units": more than 0 are missing, less than 0 too many. */
const open = (findings: StockFinding[]) => openFindings(findings).map((f) => `${f.at.slice(5, 10)} ${f.units}`);

describe('what a stock count found', () => {
  it('stays open until it turns up again', () => {
    expect(open([count('01-10', 3)])).toEqual(['01-10 3']);
    expect(open([count('01-10', -1)])).toEqual(['01-10 -1']);
    expect(open([count('01-10', 3), count('02-10', -3)])).toEqual([]);
    expect(open([count('01-10', 3), count('02-10', -1)])).toEqual(['01-10 2']);
    expect(open([count('01-10', 3), count('02-10', -5)])).toEqual(['02-10 -2']);
    expect(open([count('01-10', 3), count('02-10', 2)])).toEqual(['01-10 3', '02-10 2']);
  });

  it('is taken off the latest count first', () => {
    expect(open([count('01-10', 5), count('03-10', 2), count('04-10', -3)])).toEqual(['01-10 4']);
  });

  it('is no difference when the next count shows that it was wrong, and leaves earlier losses where they were', () => {
    expect(open([count('01-10', 2), count('03-10', -5), count('04-10', 5)])).toEqual(['01-10 2']);
    expect(open([count('01-10', 2), count('03-10', -2), count('04-10', 2)])).toEqual(['04-10 2']); // found, and gone again
  });

  it('is found again at the till', () => {
    expect(open([count('01-10', 2), count('01-11', -4), count('01-12', 2), found('01-13', 1), count('01-14', 4)])).toEqual(['01-10 2', '01-12 1']);
    expect(open([count('01-10', 3), found('01-20', 2)])).toEqual(['01-10 1']);
    expect(open([count('01-10', 3), found('01-20', 5)])).toEqual([]); // two more than were missing: nothing to look for
  });
});

describe('goods that are sold before their invoice is entered', () => {
  it('are missing in the next count, and that is explained', () => {
    expect(open([found('01-10', 3, '01-12'), count('02-01', 3)])).toEqual([]);
    expect(open([found('01-10', 3, '01-12'), count('02-01', 4)])).toEqual(['02-01 1']);
  });

  it('explain nothing before the invoice, or without one', () => {
    expect(open([found('01-10', 3, '02-12'), count('02-01', 3)])).toEqual(['02-01 3']);
    expect(open([found('01-10', 3), count('02-01', 3)])).toEqual(['02-01 3']);
  });

  it('explain nothing any more once somebody has corrected the stock by hand', () => {
    expect(open([found('01-10', 3, '01-12'), byHand('01-13', 3), count('02-01', 3)])).toEqual(['02-01 3']);
  });

  it('are explained before anything else is, and whole', () => {
    expect(open([found('01-10', 10, '01-20'), count('01-15', 1), count('02-01', 10), byHand('02-02', -1)])).toEqual([]);
    expect(open([found('01-10', 6, '01-20'), count('01-15', 8), count('02-01', 18), count('03-01', 3), count('04-01', -18)])).toEqual(['01-15 5']);
  });

  it('are never too many themselves', () => {
    expect(open([found('01-10', 3, '01-12')])).toEqual([]);
  });
});

describe('a correction by hand', () => {
  it('ends a difference when all of it fits', () => {
    expect(open([count('01-10', 3), byHand('01-11', -3)])).toEqual([]);
    expect(open([count('01-10', 3), byHand('01-11', -2)])).toEqual(['01-10 1']);
    expect(open([count('01-10', -3), byHand('01-11', 3)])).toEqual([]);
    expect(open([count('01-10', 2), count('01-20', 2), byHand('01-21', -4)])).toEqual([]);
  });

  it('is about the last count, even if others found too many', () => {
    expect(open([count('01-10', -9), count('01-11', 1), byHand('01-12', -1), count('02-01', 9)])).toEqual([]);
  });

  it('leaves two counts to themselves', () => {
    expect(open([count('01-10', -5), byHand('01-11', 2), count('01-20', 5)])).toEqual([]);
    expect(open([count('01-10', 3), byHand('01-11', -2), count('01-20', -3)])).toEqual([]);
    expect(open([count('01-10', 2), byHand('01-11', -2), count('03-10', -5), count('04-10', 7)])).toEqual(['04-10 2']);
    expect(open([count('01-10', 3), byHand('01-11', -3), count('03-10', -3), count('04-10', 3)])).toEqual([]);
  });

  it('is about what was missing then', () => {
    expect(open([count('01-10', 3), byHand('01-11', -3), count('03-10', 2)])).toEqual(['03-10 2']);
    expect(open([byHand('01-09', -3), count('01-10', 3)])).toEqual(['01-10 3']);
  });

  it('is about something else when it doesn’t, and is no difference itself', () => {
    expect(open([count('01-10', 3), byHand('01-11', -10)])).toEqual(['01-10 3']);
    expect(open([count('01-10', 3), byHand('01-11', 3)])).toEqual(['01-10 3']);
    expect(open([byHand('01-11', 3), byHand('01-12', -20)])).toEqual([]);
  });
});

describe('a difference that nobody can explain', () => {
  it('stays until the product is counted', () => {
    expect(open([unknown('05-01', -10)])).toEqual(['05-01 -10']);
    expect(open([unknown('05-01', -10, '04-01')])).toEqual(['05-01 -10']);
    expect(open([unknown('05-01', -10, '05-20')])).toEqual([]);
  });

  it('is what a count has found, before or after', () => {
    expect(open([count('03-01', 10), unknown('05-01', -10, '03-01')])).toEqual([]);
    expect(open([unknown('05-01', -10, '05-20'), count('05-20', 10)])).toEqual([]);
    expect(open([unknown('05-01', -10, '05-20'), count('05-20', 12)])).toEqual(['05-20 2']);
  });
});

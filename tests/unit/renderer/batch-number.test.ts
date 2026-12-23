/** Default batch numbers: a product can't have the same number twice, so none may come up again. */
describe('nextBatchNumber', () => {
  let saved: Record<string, string>;
  const start = (): (() => string) => {
    let fn!: () => string;
    jest.isolateModules(() => { fn = require('@/lib/batch-number').nextBatchNumber; });
    return fn;
  };

  beforeEach(() => {
    saved = {};
    (global as unknown as { localStorage: unknown }).localStorage = {
      getItem: (k: string) => saved[k] ?? null,
      setItem: (k: string, v: string) => { saved[k] = v; },
    };
    jest.useFakeTimers().setSystemTime(new Date(2026, 11, 23, 23, 30));
  });
  afterEach(() => {
    jest.useRealTimers();
    delete (global as unknown as { localStorage?: unknown }).localStorage;
  });

  it('goes on counting after a restart', () => {
    const morning = start();
    expect([morning(), morning()]).toEqual(['BN-20261223-001', 'BN-20261223-002']);
    const evening = start();
    expect(evening()).toBe('BN-20261223-003');
  });

  it('goes on when another window has counted meanwhile', () => {
    const here = start();
    const there = start();
    expect([here(), there(), here(), there()].map(s => s.slice(-3))).toEqual(['001', '002', '003', '004']);
  });

  it('starts again on a new day, by the local date', () => {
    const next = start();
    next();
    next();
    jest.setSystemTime(new Date(2026, 11, 24, 0, 10));
    expect(next()).toBe('BN-20261224-001');
  });

  it('does not begin again after 999', () => {
    saved.pharmasys_batch_numbers = JSON.stringify({ day: '20261223', n: 998 });
    const next = start();
    expect([next(), next(), next()].map(s => s.slice(12))).toEqual(['999', '1000', '1001']);
  });

  it('works when nothing can be stored, or something unreadable was', () => {
    saved.pharmasys_batch_numbers = '{';
    expect(start()()).toBe('BN-20261223-001');
    (global as unknown as { localStorage: unknown }).localStorage = {
      getItem: () => { throw new Error('denied'); },
      setItem: () => { throw new Error('denied'); },
    };
    const next = start();
    expect([next(), next()].map(s => s.slice(-3))).toEqual(['001', '002']);
  });
});

/** The lines of the first page: the most important first, and never more of one kind than one can read. */
import { linesOf } from '@/components/dashboard/to-do';
import { TOURS } from '@/tours/tour-definitions';
import { MENU } from '@/lib/menu';
import type { ToDo, WrongDrawer } from '@/api/types';

const TODAY = '2026-12-25';
const t = (key: string, values: Record<string, unknown> = {}) => key.replace(/{{(\w+)}}/g, (_, name) => String(values[name]));
const plain = (text: string) => text.replace(/[\u2068\u2069]/g, ''); // names are kept apart from Arabic text around them
const lines = (todo: ToDo, { seen = [], may = true }: { seen?: string[]; may?: boolean } = {}) =>
  linesOf(todo, { t, may: () => may, seen: new Set(seen) }, TODAY).map((line) => ({ ...line, title: plain(line.title), detail: plain(line.detail) }));
const drawer = (shift_id: number, variance: number, notes: string | null = null): WrongDrawer =>
  ({ shift_id, variance, notes, username: 'sara', closed_at: '2026-12-24 22:05:00' });
const debt = (supplier_id: number, due: string, amount = 1000) => ({ supplier_id, supplier: `S${supplier_id}`, due, amount });

const EVERYTHING: Required<ToDo> = {
  expired: { batches: 12, worth: 84_300 }, debts: [1, 2, 3, 4, 5].map((n) => debt(n, '2026-12-20')), drawers: [drawer(7, -500), drawer(6, 200)],
  forgotten_shifts: [{ shift_id: 5, username: 'omar', opened_at: '2026-12-23 08:00:00' }], no_price: 3, parked: { lines: 4, invoices: 2 },
  running_out: { products: 20, sold_out: 5 }, doubled_sales: 2, full_count: { name: 'All', counted: 1200, to_count: 1800 }, daily_count: 10,
  forgotten_counts: 1, found: { times: 6, last: 99 }, old_copy: { last: null },
};

it('red comes before amber, and grey last', () => {
  const tones = lines(EVERYTHING).map((line) => line.tone);
  expect(tones.slice(0, 6)).toEqual(['red', 'red', 'red', 'red', 'red', 'red']);
  expect(tones.lastIndexOf('red')).toBeLessThan(tones.indexOf('grey'));
  expect(tones.lastIndexOf('amber')).toBeLessThan(tones.indexOf('grey'));
});

it('nothing is said about what is not there', () => {
  expect(lines({})).toEqual([]);
  expect(lines({
    expired: { batches: 0, worth: 0 }, debts: [], drawers: [], forgotten_shifts: [], no_price: 0, parked: { lines: 0, invoices: 0 },
    running_out: { products: 0, sold_out: 0 }, doubled_sales: 0, daily_count: 0, forgotten_counts: 0, found: { times: 0, last: 0 },
  })).toEqual([]);
});

it('every line has a key of its own and leads to a page', () => {
  const all = lines(EVERYTHING);
  expect(new Set(all.map((line) => line.id)).size).toBe(all.length);
  for (const { to } of all) expect(MENU.some(({ path }) => to === path || to.startsWith(`${path}/`))).toBe(true);
});

it('says since when, or until when, a supplier waits', () => {
  expect(lines({ debts: [debt(1, '2026-12-24', 938_725), debt(2, TODAY), debt(3, '2026-12-26')] }).map((l) => [l.title, l.detail])).toEqual([
    ['S1 is waiting for 938,725', 'Late since 24/12/2026'], ['S2 is waiting for 1,000', 'Due today'], ['S3 is waiting for 1,000', 'Due tomorrow'],
  ]);
  expect(lines({ debts: [{ supplier_id: null, supplier: null, due: TODAY, amount: 50 }] })[0].title).toBe('Invoices without a supplier: 50 to pay');
});

it('takes three suppliers one by one, and the others together', () => {
  const all = lines({ debts: EVERYTHING.debts });
  expect(all).toHaveLength(4);
  expect(all[3]).toMatchObject({ title: 'More suppliers who are waiting: 2', detail: 'Together: 2,000', state: { tab: 'suppliers' } });
});

describe('drawers', () => {
  it('one or two are named, with what was written down', () => {
    expect(lines({ drawers: [drawer(7, -500, 'Wrong change'), drawer(6, 200)] })).toMatchObject([
      { tone: 'red', title: 'sara: 500 missing in the drawer', detail: 'Closed on 24/12/2026 22:05 · “Wrong change”', state: { shiftId: 7 } },
      { tone: 'amber', title: 'sara: 200 too much in the drawer', state: { shiftId: 6 } },
    ]);
  });

  it('more of them take one line, which one can tick off', () => {
    const drawers = [drawer(7, -500), drawer(6, 200), drawer(5, -50)];
    const [line, ...others] = lines({ drawers });
    expect(others).toEqual([]);
    expect(line).toMatchObject({ title: 'Drawers that did not match: 3', detail: 'In the last days 550 were missing, and 200 were too much.' });
    expect(lines({ drawers }, { seen: line.news })).toEqual([]);
    expect(lines({ drawers: [drawer(8, -10), ...drawers] }, { seen: line.news }).map((l) => l.id)).toEqual(['drawer-8']);
  });
});

it('goods found at the till are news again when more were found', () => {
  const [line] = lines({ found: { times: 6, last: 99 } });
  expect(lines({ found: { times: 6, last: 99 } }, { seen: line.news })).toEqual([]);
  expect(lines({ found: { times: 7, last: 104 } }, { seen: line.news })).toHaveLength(1);
});

it('does not offer what somebody may not do', () => {
  const buttons = (may: boolean) => lines({ expired: { batches: 1 }, debts: [debt(1, TODAY)] }, { may }).map((line) => line.button);
  expect(buttons(true)).toEqual(['Take them out', 'Pay']);
  expect(buttons(false)).toEqual(['Look', 'Look']);
  expect(lines({ expired: { batches: 1 } })[0].detail).not.toMatch(/cost/);
});

it('a copy that is old is less urgent than none at all', () => {
  expect(lines({ old_copy: { last: null } })[0]).toMatchObject({ tone: 'amber', title: 'All data of the shop is on one computer' });
  expect(lines({ old_copy: { last: '2026-12-01' } })[0]).toMatchObject({ tone: 'grey', title: 'The last copy outside this computer is from 01/12/2026' });
});

it('has a tour', () => {
  expect(TOURS.find((tour) => tour.id === 'dashboard')!.steps.map((step) => step.target)).toEqual(['[data-tour="home-todo"]', '[data-tour="home-figures"]', '[data-tour="home-lists"]']);
});

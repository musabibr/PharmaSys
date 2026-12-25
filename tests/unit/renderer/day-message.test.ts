import type { DayReport } from '@/api/types';
import { dayMessage, partsOf } from '@/components/reports/day-message';
import arabic from '@/i18n/ar.json';

const fill = (text: string, values: Record<string, unknown> = {}) => text.replace(/{{(\w+)}}/g, (_, name) => String(values[name]));
const en = (key: string, values?: Record<string, unknown>) => fill(key, values);
const ar = (key: string, values?: Record<string, unknown>) => { expect(arabic).toHaveProperty([key]); return fill((arabic as Record<string, string>)[key], values); };
const plain = (text: string) => text.replace(/[\u2068\u2069]/g, '');

const DAY: DayReport = {
  date: '2026-12-24', until: null,
  sold: { amount: 900_000, cash: 700_000, banks: [{ name: 'Bankak', amount: 200_000 }], sales: 42, came_back: 5000, usual: 750_000, best: [{ name: 'Panadol', amount: 90_000 }] },
  expenses: [{ name: '[Auto] Rent', amount: 30_000 }, { name: 'Tea', amount: 500 }], left: 120_000,
  drawers: [{ username: 'sara', is_open: false, variance: -500, notes: 'Change' }, { username: 'huda', is_open: false, variance: 0, notes: null }, { username: 'omar', is_open: true, variance: 0, notes: null }],
  below_cost: [{ name: 'Insulin', lost: 300 }], found: [{ name: 'Zinc', username: 'sara' }], thrown_away: [{ name: 'Syrup', type: 'expiry', cost: 1200 }],
  bills: [{ supplier_id: 1, supplier: 'Amipharma', due: '2026-12-28', amount: 40_000 }], sold_out: ['Brufen'], expiring: Array.from({ length: 8 }, (_, i) => `E${i}`),
};

it('says the day in a few lines', () => {
  expect(plain(dayMessage(DAY, { t: en, language: 'en', shop: 'Shifa' }))).toBe(`*Shifa*
Thursday 24/12/2026

*Sales: 900,000* (receipts: 42)
20% more than usual for a Thursday
Cash 700,000 · Bankak 200,000
Came back: 5,000, already taken off

Expenses: 30,500 (Rent 30,000 · Tea 500)
*Left for you: 120,000*

Drawer of sara: 500 missing (Change)
Drawer of huda: right
Drawer of omar: still open

Sold most: Panadol: 90,000
Sold below cost: Insulin, 300 lost
On the shelf although the records said none: Zinc (sara)
Goods thrown away, cost 1,200: Syrup (expired)

Sold out: Brufen
Expires this month: E0 · E1 · E2 · and 5 more

To pay this week:
- Amipharma 40,000 (due 28/12)`);
});

it('has every text in Arabic, with English digits', () => {
  const text = plain(dayMessage({ ...DAY, until: '14:30', sold: { ...DAY.sold!, usual: 1_200_000 } }, { t: ar, language: 'ar', shop: 'الشفاء' }));
  expect(text).toContain('الخميس 24/12/2026');
  expect(text).toContain('حتى الساعة 14:30');
  expect(text).not.toMatch(/[٠-٩]|{{/);
});

it('leaves out what isn\'t wanted, what is empty, and what this user may not see', () => {
  const all = partsOf(DAY, en).map(({ id }) => id);
  expect(plain(dayMessage(DAY, { t: en, language: 'en', shop: 'S', without: new Set(all) })).split('\n\n')).toHaveLength(2);
  const little: DayReport = { date: '2026-12-24', until: null, expenses: [], drawers: [], sold_out: [] };
  expect(dayMessage(little, { t: en, language: 'en', shop: 'S' })).toBe('*S*\nThursday 24/12/2026');
  expect(partsOf(little, en).map(({ id }) => id)).toEqual(['expenses', 'drawers', 'sold_out']);
});

it('compares a day that isn\'t over with the same time, and says when nobody counted', () => {
  const text = plain(dayMessage({ ...DAY, until: '15:00', drawers: [{ username: 'sara', is_open: false, variance: 0, notes: 'Auto-closed: shift exceeded 24 hours.' }] }, { t: en, language: 'en', shop: 'S' }));
  expect(text).toContain('Until 15:00');
  expect(text).toContain('20% more than usual for a Thursday at this time');
  expect(text).toContain('Drawer of sara: closed without counting');
});

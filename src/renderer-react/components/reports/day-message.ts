/** How a day went, as a text for WhatsApp: only what is worth saying, and short enough for a phone. */
import type { DayReport } from '@/api/types';
import { formatAmount, isolated } from '@/lib/utils';
import { dayText, weekdayText } from '@/lib/when';

export type DayPart = 'best' | 'expenses' | 'left' | 'drawers' | 'below_cost' | 'found' | 'thrown_away' | 'sold_out' | 'expiring' | 'bills';

type Translate = (key: string, values?: Record<string, unknown>) => string;

interface Options {
  /** In the language of the message, which needn't be that of the program. */
  t: Translate;
  language: string;
  shop: string;
  /** What the user doesn't want in it. */
  without?: ReadonlySet<DayPart>;
}

/** What can be left out, in the order of the message. What this user may not see isn't offered. */
export function partsOf(day: DayReport, t: Translate): Array<{ id: DayPart; name: string }> {
  const parts: Array<[DayPart, string, unknown]> = [
    ['expenses', t('Expenses'), day.expenses],
    ['left', t('What is left for you'), day.left],
    ['drawers', t('Drawers'), day.drawers],
    ['best', t('Sold most'), day.sold],
    ['below_cost', t('Sold below cost'), day.below_cost],
    ['found', t('Found at the till'), day.found],
    ['thrown_away', t('Goods thrown away'), day.thrown_away],
    ['sold_out', t('Sold out'), day.sold_out],
    ['expiring', t('Expires this month'), day.expiring],
    ['bills', t('To pay this week'), day.bills],
  ];
  return parts.filter(([, , data]) => data !== undefined).map(([id, name]) => ({ id, name }));
}

/** Up to so many names are written; of a longer list only the first few, or nobody reads the message. */
const NAMES = 6;
const FIRST = 3;

/** Each entry keeps its own direction, so that a price stays next to its name in Arabic text. */
function list(entries: string[], t: Translate): string {
  if (entries.length <= NAMES) return entries.map(isolated).join(' · ');
  return [...entries.slice(0, FIRST).map(isolated), t('and {{count}} more', { count: entries.length - FIRST })].join(' · ');
}

const bold = (text: string) => `*${text}*`;

function usual(sold: NonNullable<DayReport['sold']>, { date, until }: DayReport, { t, language }: Options): string[] {
  if (!sold.usual || sold.usual <= 0) return [];
  const day = new Intl.DateTimeFormat(language === 'ar' ? 'ar' : 'en', { weekday: 'long', timeZone: 'UTC' }).format(new Date(`${date}T12:00:00Z`));
  const percent = Math.round((sold.amount / sold.usual - 1) * 100);
  if (until) {
    if (Math.abs(percent) < 5) return [t('As usual for a {{day}} at this time', { day })];
    return [percent > 0
      ? t('{{percent}}% more than usual for a {{day}} at this time', { percent, day })
      : t('{{percent}}% less than usual for a {{day}} at this time', { percent: -percent, day })];
  }
  if (Math.abs(percent) < 5) return [t('As usual for a {{day}}', { day })];
  return [percent > 0
    ? t('{{percent}}% more than usual for a {{day}}', { percent, day })
    : t('{{percent}}% less than usual for a {{day}}', { percent: -percent, day })];
}

function salesOf(day: DayReport, options: Options): string[] {
  const { sold } = day;
  if (!sold) return [];
  const { t } = options;
  if (sold.sales === 0 && sold.came_back === 0) return [bold(t('Nothing was sold.'))];
  return [
    bold(t('Sales: {{amount}}', { amount: formatAmount(sold.amount) })) + ` (${t('receipts: {{count}}', { count: sold.sales })})`,
    ...usual(sold, day, options),
    list([
      t('Cash {{amount}}', { amount: formatAmount(sold.cash) }),
      ...sold.banks.map(({ name, amount }) => `${name ?? t('Bank')} ${formatAmount(amount)}`),
    ], t),
    ...(sold.came_back > 0 ? [t('Came back: {{amount}}, already taken off', { amount: formatAmount(sold.came_back) })] : []),
  ];
}

function drawersOf(drawers: NonNullable<DayReport['drawers']>, t: Translate): string[] {
  return drawers.map(({ username, is_open, variance, notes }) => {
    const name = isolated(username);
    if (is_open) return t('Drawer of {{name}}: still open', { name });
    if (notes?.startsWith('Auto-closed')) return t('Drawer of {{name}}: closed without counting', { name }); // by an earlier version
    if (variance === 0) return t('Drawer of {{name}}: right', { name });
    const amount = formatAmount(Math.abs(variance));
    const text = variance < 0 ? t('Drawer of {{name}}: {{amount}} missing', { name, amount }) : t('Drawer of {{name}}: {{amount}} too much', { name, amount });
    return notes ? `${text} (${isolated(notes)})` : text;
  });
}

export function dayMessage(day: DayReport, options: Options): string {
  const { t, language, shop, without } = options;
  const wants = (part: DayPart) => !without?.has(part);
  /** "Name: this · that", or nothing if there is nothing to say. */
  const line = (part: DayPart, name: string, entries: string[] | undefined) =>
    (wants(part) && entries && entries.length > 0 ? [`${name}: ${list(entries, t)}`] : []);
  const spent = day.expenses?.reduce((sum, { amount }) => sum + amount, 0) ?? 0;
  const wasted = day.thrown_away?.reduce((sum, { cost }) => sum + (cost ?? 0), 0) ?? 0;

  const groups = [
    [bold(shop), weekdayText(new Date(`${day.date}T12:00:00`), language), ...(day.until ? [t('Until {{time}}', { time: day.until })] : [])],
    salesOf(day, options),
    [
      ...(wants('expenses') && day.expenses && spent > 0
        ? [`${t('Expenses: {{amount}}', { amount: formatAmount(spent) })} (${list(day.expenses.map(({ name, amount }) => `${name.replace(/^\[Auto\] */, '')} ${formatAmount(amount)}`), t)})`] : []),
      ...(wants('left') && day.left !== undefined ? [bold(t('Left for you: {{amount}}', { amount: formatAmount(day.left) }))] : []),
    ],
    wants('drawers') && day.drawers ? drawersOf(day.drawers, t) : [],
    [
      ...line('best', t('Sold most'), day.sold?.best.map(({ name, amount }) => `${name}: ${formatAmount(amount)}`)),
      ...line('below_cost', t('Sold below cost'), day.below_cost?.map(({ name, lost }) => t('{{name}}, {{amount}} lost', { name, amount: formatAmount(lost) }))),
      ...line('found', t('On the shelf although the records said none'), day.found?.map(({ name, username }) => `${name} (${username})`)),
      ...line('thrown_away', wasted > 0 ? t('Goods thrown away, cost {{amount}}', { amount: formatAmount(wasted) }) : t('Goods thrown away'),
        day.thrown_away?.map(({ name, type }) => `${name} (${type === 'expiry' ? t('expired') : t('damaged')})`)),
    ],
    [
      ...line('sold_out', t('Sold out'), day.sold_out),
      ...line('expiring', t('Expires this month'), day.expiring),
    ],
    wants('bills') && day.bills?.length ? [`${t('To pay this week')}:`, ...day.bills.map(({ supplier, amount, due }) => (
      `- ${t('{{name}} {{amount}} (due {{date}})', { name: isolated(supplier ?? t('Without a supplier')), amount: formatAmount(amount), date: dayText(due).slice(0, 5) })}`))] : [],
  ];
  return groups.filter((lines) => lines.length > 0).map((lines) => lines.join('\n')).join('\n\n');
}

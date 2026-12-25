import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import type { Today } from '@/api/types';
import { MENU } from '@/lib/menu';
import { hasAnyPermission, resolvePermissions } from '@/lib/permissions';
import { cn, formatAmount } from '@/lib/utils';
import { weekdayText } from '@/lib/when';
import { useAuthStore } from '@/stores/auth.store';

interface Figure { label: string; amount: number; notes: string[]; to: string; state?: unknown }

/** How the shop is doing, at a glance. A click leads to the page behind the number, if one may open it. */
export function Figures({ today: { sold, left, drawers, owed, stock } }: { today: Today }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.currentUser)!;
  const permissions = resolvePermissions(user);
  const mayOpen = (path: string) => hasAnyPermission(user.role, permissions, MENU.find((page) => page.path === path)!.may);
  const number = (amount: number) => `\u2068${formatAmount(amount)}\u2069`;

  const figures: Figure[] = [
    ...(sold ? [{
      label: t('Sold today'), amount: sold.today, to: '/transactions',
      notes: [t('Receipts: {{count}}', { count: sold.sales }), ...(sold.usual ? [t('Usual on this weekday: {{amount}}', { amount: number(sold.usual) })] : [])],
    }] : []),
    ...(left ? [{ label: t('Left for you today'), amount: left.today, to: '/profit', notes: [t('This month: {{amount}}', { amount: number(left.month) })] }] : []),
    ...(sold ? [{
      label: t('Sold this month'), amount: sold.month, to: '/profit',
      notes: sold.month_before ? [t('Same days last month: {{amount}}', { amount: number(sold.month_before.amount) })] : [],
    }] : []),
    ...(drawers ? [{ label: t('Cash in the drawers'), amount: drawers.cash, to: '/shifts', notes: [t('Open shifts: {{count}}', { count: drawers.open })] }] : []),
    ...(owed !== undefined ? [{ label: t('Owed to suppliers'), amount: owed, to: '/purchases', state: { tab: 'suppliers' }, notes: [] }] : []),
    ...(stock ? [{ label: t('Goods in stock, at cost'), amount: stock.cost, to: '/inventory', notes: [t('Would sell for: {{amount}}', { amount: number(stock.retail) })] }] : []),
  ];
  if (figures.length === 0) return null;

  return (
    <ul data-tour="home-figures" className="flex flex-wrap gap-3">
      {figures.map(({ label, amount, notes, to, state }) => {
        const inside = (
          <>
            <span className="block text-sm text-muted-foreground">{label}</span>
            <span className={cn('my-0.5 block text-xl font-bold tabular-nums', amount < 0 && 'text-destructive')}><bdi>{formatAmount(amount)}</bdi></span>
            {notes.map((note) => <span key={note} className="block text-xs text-muted-foreground">{note}</span>)}
          </>
        );
        const look = 'flex h-full w-full flex-col items-start justify-start rounded-lg border bg-card px-4 py-3 text-start';
        return (
          <li key={label} className="min-w-40 flex-1">
            {mayOpen(to)
              ? <button type="button" className={cn(look, 'transition-colors hover:border-primary/50 hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring')} onClick={() => navigate(to, { state })}>{inside}</button>
              : <div className={look}>{inside}</div>}
          </li>
        );
      })}
    </ul>
  );
}

/** The last two weeks. The line above the bars says what the pointer is on, or today. */
export function LastDays({ days }: { days: NonNullable<Today['sold']>['days'] }) {
  const { t, i18n } = useTranslation();
  const [at, setAt] = useState<number | null>(null);
  const most = Math.max(...days.map(({ amount }) => amount), 1);
  const today = days.length - 1;
  const chosen = days[at ?? today];
  const nameOf = (date: string) => weekdayText(new Date(`${date}T12:00:00`), i18n.language);

  return (
    <section className="rounded-lg border bg-card px-5 py-4">
      <h2 className="font-semibold">{t('Sales of the last 14 days')}</h2>
      <p className="mt-1 flex justify-between gap-3 text-sm" aria-live="polite">
        <span className="text-muted-foreground">{at === null || at === today ? t('Today') : nameOf(chosen.date)}</span>
        <b className="tabular-nums"><bdi>{formatAmount(chosen.amount)}</bdi></b>
      </p>
      <ul className="mt-2 flex h-28 items-end border-b" onMouseLeave={() => setAt(null)}>
        {days.map(({ date, amount }, i) => (
          <li key={date} className="h-full flex-1">
            <button type="button" className="group flex h-full w-full items-end justify-center px-px focus-visible:outline-none" aria-label={`${nameOf(date)}: ${formatAmount(amount)}`}
              onMouseEnter={() => setAt(i)} onFocus={() => setAt(i)} onBlur={() => setAt(null)}>
              <span className={cn('w-full max-w-[22px] rounded-t transition-colors group-focus-visible:ring-2 group-focus-visible:ring-ring',
                i === (at ?? today) ? 'bg-[hsl(var(--chart-1))]' : 'bg-[hsl(var(--chart-1)/0.4)]')}
                style={{ height: amount > 0 ? `max(2px, ${(amount / most) * 100}%)` : 0 }} />
            </button>
          </li>
        ))}
      </ul>
      <p className="mt-1 flex justify-between text-xs text-muted-foreground" aria-hidden>
        <span>{nameOf(days[0].date).split(' ').pop()!.slice(0, 5)}</span><span>{t('Today')}</span>
      </p>
    </section>
  );
}

export function BestSellers({ best }: { best: NonNullable<Today['sold']>['best'] }) {
  const { t } = useTranslation();
  if (best.length === 0) return null;
  return (
    <section className="rounded-lg border bg-card px-5 py-4">
      <h2 className="font-semibold">{t('Brought in most in 7 days')}</h2>
      <ol className="mt-2 space-y-1.5 text-sm">
        {best.map(({ name, amount }, i) => (
          <li key={`${i}${name}`} className="flex items-baseline gap-2">
            <span className="w-4 shrink-0 text-muted-foreground tabular-nums">{i + 1}</span>
            <span className="min-w-0 flex-1 truncate" title={name}><bdi>{name}</bdi></span>
            <b className="tabular-nums">{formatAmount(amount)}</b>
          </li>
        ))}
      </ol>
    </section>
  );
}

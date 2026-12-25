import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { Check, CircleCheck } from 'lucide-react';
import { toast } from 'sonner';
import { api } from '@/api';
import type { Today } from '@/api/types';
import { readKept, writeKept } from '@/hooks/useKept';
import { refreshWhileUsed } from '@/hooks/useLiveRefresh';
import { useStable } from '@/hooks/useStable';
import { hasAnyPermission, resolvePermissions } from '@/lib/permissions';
import { cn, formatAmount, isolated } from '@/lib/utils';
import { weekdayText } from '@/lib/when';
import { useAuthStore } from '@/stores/auth.store';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { linesOf, type Line } from './to-do';

const REFRESH_SECONDS = 120;
const NEWS_KEPT = 200;

const DOT: Record<Line['tone'], string> = { red: 'bg-destructive', amber: 'bg-amber-500', grey: 'bg-muted-foreground/50' };

/** What somebody should do today, the most important first. What is done is gone. */
export function DashboardPage() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.currentUser)!;
  const [today, setToday] = useState<Today>();
  const [error, setError] = useState('');
  const [seen, setSeen] = useState<string[]>(() => readKept<string[]>('seen') ?? []);

  const load = useStable(async () => {
    try {
      setToday(await api.dashboard.getToday());
      setError('');
    } catch (err) {
      setError((err as Error).message);
    }
  });
  useEffect(() => {
    void load();
    return refreshWhileUsed(() => void load(), REFRESH_SECONDS, window);
  }, [load]);

  /** Written at once: the page may be gone a moment later. */
  function remember(news: string[]) {
    writeKept('seen', news);
    setSeen(news);
  }
  function dismiss(news: string[]) {
    remember([...seen, ...news].slice(-NEWS_KEPT));
    toast.success(t('Taken off the list.'), { action: { label: t('Undo'), onClick: () => remember(seen) } });
  }
  function open({ to, state, news }: Line) {
    if (news) remember([...seen, ...news].slice(-NEWS_KEPT));
    navigate(to, { state });
  }

  const hour = new Date().getHours();
  const name = isolated(user.full_name?.trim() || user.username);
  const permissions = resolvePermissions(user);
  const lines = today && linesOf(today.todo, { t, seen: new Set(seen), may: (...keys) => hasAnyPermission(user.role, permissions, keys) });

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-5">
      <header data-tour="home-day" className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">
            {hour < 12 ? t('Good morning, {{name}}', { name }) : hour < 17 ? t('Good afternoon, {{name}}', { name }) : t('Good evening, {{name}}', { name })}
          </h1>
          <p className="mt-0.5 text-sm text-muted-foreground">{weekdayText(new Date(), i18n.language)}</p>
        </div>
        {today?.sold && (
          <div className="text-end">
            <p className="text-sm text-muted-foreground">{t('Sold today')}</p>
            <p className="text-3xl font-bold leading-tight tabular-nums">{formatAmount(today.sold.today)}</p>
          </div>
        )}
      </header>

      {error && (
        <p role="alert" className="flex flex-wrap items-center gap-3 rounded-md bg-destructive/10 px-4 py-3 text-sm">
          <span className="flex-1">{error}</span>
          <Button size="sm" variant="outline" onClick={() => void load()}>{t('Try again')}</Button>
        </p>
      )}

      {!lines ? !error && <Skeleton className="h-80 w-full" /> : (
        <section data-tour="home-todo" className="overflow-hidden rounded-lg border bg-card">
          {lines.length === 0 ? (
            <div className="flex flex-col items-center gap-1 px-6 py-14 text-center">
              <CircleCheck className="mb-2 h-11 w-11 text-success" strokeWidth={1.75} aria-hidden />
              <h2 className="text-lg font-semibold">{t('Nothing left to do')}</h2>
              <p className="text-sm text-muted-foreground">{t('Whatever needs somebody will show up here by itself.')}</p>
            </div>
          ) : (
            <>
              <h2 className="border-b px-5 py-3 font-semibold">{t('Things to do: {{count}}', { count: lines.length })}</h2>
              <ul className="divide-y">
                {lines.map((line) => (
                  <li key={line.id} className="flex items-center gap-4 px-5 py-3">
                    <span className={cn('h-3 w-3 shrink-0 rounded-full', DOT[line.tone])} aria-hidden />
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold">{line.title}</p>
                      <p className="text-sm text-muted-foreground">{line.detail}</p>
                    </div>
                    {line.news && (
                      <Button variant="ghost" size="icon" className="shrink-0" title={t('Seen, take it off the list')} aria-label={t('Seen, take it off the list')} onClick={() => dismiss(line.news!)}>
                        <Check className="h-4 w-4" />
                      </Button>
                    )}
                    <Button variant={line.tone === 'red' ? 'default' : 'outline'} className="min-w-32 shrink-0" onClick={() => open(line)}>{line.button}</Button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
      )}

      {(today?.sold || today?.stock) && (
        <dl data-tour="home-figures" className="flex flex-wrap gap-x-8 gap-y-2 px-1 text-sm">
          {[
            ...(today.sold ? [[t('Sales today'), today.sold.sales], [t('Sold this month'), today.sold.month]] as const : []),
            ...(today.stock ? [[t('Goods in stock, what they cost'), today.stock.cost], [t('Goods in stock, what they sell for'), today.stock.retail]] as const : []),
          ].map(([label, amount]) => (
            <div key={label}>
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="text-base font-semibold tabular-nums">{formatAmount(amount)}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}

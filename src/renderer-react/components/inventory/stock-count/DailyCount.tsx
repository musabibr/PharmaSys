import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { CalendarCheck, Check } from 'lucide-react';
import { api } from '@/api';
import type { CycleCountSummary } from '@/api/types';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useAnyPermission, useIsAdmin } from '@/hooks/usePermission';
import { STOCK_COUNT_PERMISSIONS } from '@/lib/permissions';
import { formatDate } from '@/lib/utils';
import { useNumberSetting, useSettingsStore } from '@/stores/settings.store';
import { todayLocalISO } from '../../../../core/common/dates';

const A_DAY = [5, 10, 20, 30, 50];

/**
 * A few products every day, those first that were not counted for the longest
 * time. Administrators turn it on; then whoever counts finds today's here.
 */
export function DailyCount({ counts, onOpen }: { counts: CycleCountSummary[]; onOpen: (id: number) => void }) {
  const { t } = useTranslation();
  const isAdmin = useIsAdmin();
  const canCount = useAnyPermission(STOCK_COUNT_PERMISSIONS);
  const setSetting = useSettingsStore((s) => s.setSetting);
  const aDay = useNumberSetting('daily_count_products');
  const [starting, setStarting] = useState(false);
  if (aDay === 0 && !isAdmin) return null;

  const today = todayLocalISO();
  const todays = counts.find((c) => c.kind === 'daily' && c.status !== 'cancelled' && c.created_at.slice(0, 10) === today);
  const isDone = todays?.status === 'completed';

  const handleStart = () => {
    if (todays) { onOpen(todays.id); return; }
    setStarting(true);
    api.cycleCounts.startDaily(t("Today's products, {{day}}", { day: formatDate(today).replace(/-/g, '/') })).then(
      (count) => onOpen(count.id),
      (err: Error) => { toast.error(err.message); setStarting(false); }
    );
  };
  const handleChange = (value: string) => {
    setSetting('daily_count_products', value).catch((err: Error) => { toast.error(err.message); });
  };

  return (
    <div className="flex flex-wrap items-center gap-3 rounded-md border px-3 py-2 text-sm">
      <CalendarCheck className="h-4 w-4 shrink-0 text-muted-foreground" />
      <span className="min-w-64 flex-1">
        <span className="font-medium">{t('A few products every day')}</span>
        <span className="block text-xs text-muted-foreground">{t('Those that were not counted for the longest time. Then a full count is hardly ever needed.')}</span>
      </span>
      {isAdmin && (
        <Select value={String(aDay)} onValueChange={handleChange}>
          <SelectTrigger className="h-8 w-40" aria-label={t('A few products every day')}><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="0">{t('Off')}</SelectItem>
            {[...new Set([...A_DAY, aDay])].filter((n) => n > 0).sort((a, b) => a - b).map((n) => <SelectItem key={n} value={String(n)}>{t('{{n}} a day', { n })}</SelectItem>)}
          </SelectContent>
        </Select>
      )}
      {aDay > 0 && canCount && (
        isDone
          ? <span className="flex items-center gap-1.5 text-success"><Check className="h-4 w-4" />{t('Done for today')}</span>
          : <Button size="sm" disabled={starting} onClick={handleStart}>{todays ? t("Go on with today's products") : t("Count today's products")}</Button>
      )}
    </div>
  );
}

import { useTranslation } from 'react-i18next';
import { cn } from '@/lib/utils';
import { dayText } from '@/lib/when';
import { DUE_CLASS, dueTone, dueWords } from './due';

/** "9 days late", with the day itself below it. Invoices are announced 7 days ahead, if they don't say otherwise. */
export function DueDay({ day, alertDays = 7 }: { day: string; alertDays?: number }) {
  const { t, i18n } = useTranslation();
  const { text, values } = dueWords(day, i18n.language);
  const tone = dueTone(day, alertDays);
  return (
    <span className="block whitespace-nowrap leading-tight">
      <span className={cn('block', DUE_CLASS[tone], tone !== 'later' && 'font-medium')}>{t(text, values)}</span>
      <span className="block text-xs tabular-nums text-muted-foreground">{dayText(day)}</span>
    </span>
  );
}

import { useTranslation } from 'react-i18next';
import { cn, formatAmount } from '@/lib/utils';
import type { DebtParts } from './debts';

/** What is owed, and how old that is. */
export function DebtAges({ debt }: { debt: DebtParts }) {
  const { t } = useTranslation();
  const parts: Array<[string, number, string]> = [
    [t('Late up to 15 days'), debt.late_15, 'text-destructive'],
    [t('Late 16 to 30 days'), debt.late_30, 'text-destructive'],
    [t('Late more than 30 days'), debt.late_more, 'text-destructive'],
    [t('Due soon'), debt.soon, 'text-amber-700 dark:text-amber-400'],
    [t('Due later'), debt.later, ''],
  ];
  return (
    <dl className="flex divide-x rounded-md border bg-card rtl:divide-x-reverse">
      <div className="flex-1 bg-muted/50 px-3 py-2">
        <dt className="text-xs text-muted-foreground">{t('You owe')} SDG</dt>
        <dd className="text-lg font-bold tabular-nums">{formatAmount(debt.owed)}</dd>
      </div>
      {parts.map(([label, amount, colour]) => (
        <div key={label} className="flex-1 px-3 py-2">
          <dt className="text-xs text-muted-foreground">{label}</dt>
          <dd className={cn('text-base font-semibold tabular-nums', amount > 0 ? colour : 'text-muted-foreground')}>{amount > 0 ? formatAmount(amount) : '–'}</dd>
        </div>
      ))}
    </dl>
  );
}

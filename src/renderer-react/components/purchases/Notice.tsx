import { useTranslation } from 'react-i18next';
import { CircleAlert, CircleCheck, Undo2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';

export interface NoticeText {
  text: string;
  isError?: boolean;
  undo?: () => void;
}

/** What was just done, with its Undo. It has a place of its own in the heading of a table, so it never covers what is typed next. */
export function Notice({ notice, className, children }: { notice: NoticeText | null; className?: string; children?: React.ReactNode }) {
  const { t } = useTranslation();
  const Icon = notice?.isError ? CircleAlert : CircleCheck;
  return (
    <div role="status" className={cn('flex h-9 min-w-0 flex-1 items-center gap-2 text-sm', className)}>
      {!notice ? children : (
        <>
          <Icon className={cn('h-4 w-4 shrink-0', notice.isError ? 'text-destructive' : 'text-success')} />
          <span className={cn('min-w-0 truncate', notice.isError && 'text-destructive')} title={notice.text}>{notice.text}</span>
          {notice.undo && (
            <Button size="sm" variant="outline" className="h-8 shrink-0 gap-1.5" onClick={notice.undo}><Undo2 className="h-3.5 w-3.5" />{t('Undo')}</Button>
          )}
        </>
      )}
    </div>
  );
}

/** The unit next to a quantity. A choice only where there is one. */
export function UnitChoice({ value, options, label, disabled, className, onChange }: {
  value: string; options: Array<{ value: string; label: string }>; label: string; disabled?: boolean; className?: string; onChange: (value: string) => void;
}) {
  if (options.length < 2) return <span className={cn('flex shrink-0 items-center px-3 text-sm text-muted-foreground', className)}>{options[0]?.label}</span>;
  return (
    <select
      value={value} aria-label={label} disabled={disabled} onChange={(e) => onChange(e.target.value)}
      className={cn('shrink-0 cursor-pointer rounded-e-md bg-transparent px-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:cursor-default disabled:opacity-60 [&>option]:bg-popover [&>option]:text-popover-foreground', className)}
    >
      {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  );
}

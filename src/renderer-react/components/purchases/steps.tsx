/** Moving through an invoice: where one is, and the buttons that stay in view below. */
import type { ReactNode } from 'react';
import { CheckCircle2 } from 'lucide-react';
import { cn } from '@/lib/utils';

export function Stepper<S extends string>({ steps, current, className }: {
  steps: Array<{ id: S; label: string }>;
  current: S;
  className?: string;
}) {
  const now = steps.findIndex(s => s.id === current);
  return (
    <div className={cn('flex items-center gap-1', className)}>
      {steps.map(({ id, label }, i) => (
        <div key={id} className="flex items-center gap-1 flex-1">
          <div className={cn('flex items-center gap-1.5', i === now ? 'text-primary font-semibold' : i < now ? 'text-primary/70' : 'text-muted-foreground')}>
            <div className={cn('flex h-6 w-6 items-center justify-center rounded-full text-xs', i <= now ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground')}>
              {i < now ? <CheckCircle2 className="h-3.5 w-3.5" /> : i + 1}
            </div>
            <span className="text-xs whitespace-nowrap">{label}</span>
          </div>
          {i < steps.length - 1 && <div className={cn('flex-1 h-px mx-1', i < now ? 'bg-primary' : 'bg-border')} />}
        </div>
      ))}
    </div>
  );
}

export function StepFooter({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <div className={cn('shrink-0 flex items-center justify-between border-t bg-background/95 backdrop-blur px-4 py-2.5 shadow-[0_-2px_8px_rgba(0,0,0,0.06)]', className)}>
      {children}
    </div>
  );
}

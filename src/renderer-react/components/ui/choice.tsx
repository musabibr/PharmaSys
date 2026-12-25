import { cn } from '@/lib/utils';

/** One of a few answers that are all in sight. */
export function Choice({ chosen, className, ...props }: { chosen: boolean } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button" aria-pressed={chosen} {...props}
      className={cn('min-h-9 min-w-0 rounded-md border px-2 text-sm font-medium tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50',
        chosen ? 'border-primary bg-primary/10 text-primary' : 'bg-background hover:bg-muted', className)}
    />
  );
}

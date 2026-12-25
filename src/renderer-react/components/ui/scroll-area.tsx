import * as React from 'react';
import { cn } from '@/lib/utils';

/** A list that scrolls. Its bar takes room of its own, so it never covers the last column. */
export const ScrollArea = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(({ className, ...props }, ref) => (
  <div ref={ref} className={cn('overflow-auto', className)} {...props} />
));
ScrollArea.displayName = 'ScrollArea';

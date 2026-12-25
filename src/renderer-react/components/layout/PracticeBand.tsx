import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, ChevronDown, ListChecks, RotateCcw, X } from 'lucide-react';
import { api } from '@/api';
import { hasAnyPermission, resolvePermissions } from '@/lib/permissions';
import { cn } from '@/lib/utils';
import { useAuthStore } from '@/stores/auth.store';
import { useCartStore } from '@/stores/cart.store';
import { PRACTICE_TASKS, type PracticeTaskId } from '../../../core/practice/practice-tasks';

const HIDDEN = 'pharmasys-practice-tasks-hidden';

/** A click leaves the cursor where it was: at the till, Enter would open the list again. */
const keepFocus = (e: React.MouseEvent) => e.preventDefault();

function BandButton({ children, className, ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement> & { children: ReactNode }) {
  return <button type="button" onMouseDown={keepFocus} {...rest} className={cn('practice-button', className)}>{children}</button>;
}

/** Always on top of everything in practice mode, in a colour that is nowhere else in the program. */
export function PracticeBand() {
  const { t } = useTranslation();
  const user = useAuthStore((s) => (s.isAuthenticated ? s.currentUser : null));
  const [done, setDone] = useState<PracticeTaskId[]>([]);
  /** Just done: praised for a moment, here and not in a message that covers the change at the till. */
  const [praised, setPraised] = useState<PracticeTaskId | null>(null);
  const [open, setOpen] = useState<'tasks' | 'again' | null>(null);
  const [isHidden, setHidden] = useState(() => localStorage.getItem(HIDDEN) === '1');
  const band = useRef<HTMLDivElement>(null);

  const tasks = user ? PRACTICE_TASKS.filter(({ needs }) => hasAnyPermission(user.role, resolvePermissions(user), needs)) : [];
  const next = tasks.find(({ id }) => !done.includes(id));
  const praise = tasks.find(({ id }) => id === praised);
  const count = tasks.filter(({ id }) => done.includes(id)).length;

  const tick = useCallback(async (task: PracticeTaskId, isDone: boolean) => {
    try { setDone(await api.practice.tick(task, isDone)); } catch { /* logged out meanwhile */ }
  }, []);

  useEffect(() => {
    setOpen(null);
    if (!user) return setDone([]);
    api.practice.getDone().then(setDone, () => setDone([]));
  }, [user?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => api.practice.onDone((task) => {
    setDone((old) => [...old.filter((id) => id !== task), task]);
    setPraised(task);
  }), []);

  useEffect(() => {
    if (!praised) return;
    const over = setTimeout(() => setPraised(null), 5000);
    return () => clearTimeout(over);
  }, [praised]);

  // Only the cart knows what was taken out of it.
  useEffect(() => useCartStore.subscribe((now, before) => {
    if (now.id === before.id && now.items.length < before.items.length && useAuthStore.getState().isAuthenticated) void tick('take-out', true);
  }), [tick]);

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!band.current?.contains(e.target as Node)) setOpen(null); };
    const escape = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(null); } };
    window.addEventListener('pointerdown', away, true);
    window.addEventListener('keydown', escape, true);
    return () => { window.removeEventListener('pointerdown', away, true); window.removeEventListener('keydown', escape, true); };
  }, [open]);

  function hide(hidden: boolean) {
    localStorage.setItem(HIDDEN, hidden ? '1' : '0');
    setHidden(hidden);
    setOpen(null);
  }

  return (
    <div ref={band} role="region" aria-label={t('PRACTICE. Nothing here is real.')} className="practice-band">
      <strong className="shrink-0 text-base">{t('PRACTICE. Nothing here is real.')}</strong>

      <div className="flex min-w-0 flex-1 justify-center">
        {user && (isHidden ? (
          <BandButton onClick={() => hide(false)}><ListChecks className="h-4 w-4" />{t('Try this')}</BandButton>
        ) : (
          <BandButton aria-expanded={open === 'tasks'} className="min-w-0 max-w-full" onClick={() => setOpen(open === 'tasks' ? null : 'tasks')}>
            {praise ? <Check className="h-5 w-5 shrink-0 rounded-full bg-white p-0.5 text-[#a21caf]" /> : <ListChecks className="h-4 w-4 shrink-0" />}
            <span role="status" className="min-w-0 truncate">{praise ? <><b>{t('Well done!')}</b> {t(praise.text)}</> : next ? <><b>{t('Try this')}:</b> {t(next.text)}</> : t('You have done everything. Well done!')}</span>
            <bdi className="shrink-0 tabular-nums">{count}/{tasks.length}</bdi>
            <ChevronDown className={cn('h-4 w-4 shrink-0', open === 'tasks' && 'rotate-180')} />
          </BandButton>
        ))}
      </div>

      <BandButton aria-expanded={open === 'again'} onClick={() => setOpen(open === 'again' ? null : 'again')}><RotateCcw className="h-4 w-4" />{t('Start again from the beginning')}</BandButton>
      <BandButton onClick={() => void api.practice.close()}><X className="h-4 w-4" />{t('Close')}</BandButton>

      {open === 'tasks' && (
        <section aria-label={t('Try this')} className="practice-panel inset-x-0 mx-auto w-[34rem]">
          <ul className="space-y-0.5">
            {tasks.map(({ id, text }) => {
              const isDone = done.includes(id);
              return (
                <li key={id}>
                  <button type="button" role="checkbox" aria-checked={isDone} onMouseDown={keepFocus} onClick={() => void tick(id, !isDone)}
                    className="flex min-h-10 w-full items-center gap-3 rounded-md px-2 py-1.5 text-start text-sm hover:bg-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring">
                    <span className={cn('me-1.5 flex h-5 w-5 shrink-0 items-center justify-center rounded border', isDone ? 'border-success bg-success text-success-foreground' : 'border-muted-foreground')}>
                      {isDone && <Check className="h-3.5 w-3.5" />}
                    </span>
                    <span className={cn(isDone && 'text-muted-foreground')}>{t(text)}</span>
                  </button>
                </li>
              );
            })}
          </ul>
          <div className="mt-2 flex items-center justify-between gap-3 border-t pt-2 text-xs text-muted-foreground">
            <span>{t('What you have done is ticked by itself.')}</span>
            <button type="button" className="h-9 shrink-0 rounded-md px-3 text-sm hover:bg-muted hover:text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring" onClick={() => hide(true)}>{t('Hide this list')}</button>
          </div>
        </section>
      )}
      {open === 'again' && (
        <section aria-label={t('Start again from the beginning')} className="practice-panel end-2 w-80">
          <p className="text-sm">{t('Everything you did in practice is forgotten, and the invented pharmacy is as it was at the beginning.')}</p>
          <div className="mt-3 flex gap-2">
            <button type="button" onMouseDown={keepFocus} className="practice-button h-10 flex-1 bg-[#a21caf] text-white" onClick={() => { setOpen(null); void api.practice.restart(); }}>{t('Start again')}</button>
            <button type="button" className="h-10 flex-1 rounded-md border text-sm hover:bg-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring" onMouseDown={keepFocus} onClick={() => setOpen(null)}>{t('Cancel')}</button>
          </div>
        </section>
      )}
    </div>
  );
}

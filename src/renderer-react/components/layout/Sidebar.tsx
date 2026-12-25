import { useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ChevronsLeft, ChevronsRight } from 'lucide-react';
import { pageOf, pagesFor, type MenuPage } from '@/lib/menu';
import { resolvePermissions } from '@/lib/permissions';
import { inPractice } from '@/lib/practice';
import { cn } from '@/lib/utils';
import { useAuthStore } from '@/stores/auth.store';
import { useUiStore } from '@/stores/ui.store';

/** The pages that this user may open. */
export function useMenu(): MenuPage[] {
  const user = useAuthStore((s) => s.currentUser);
  return user ? pagesFor(user.role, resolvePermissions(user)).filter((page) => !page.notInPractice || !inPractice()) : [];
}

/**
 * Every page with its name, under headings. Small, only the icons are left,
 * which gives the till more room. In low windows the entries move closer, so
 * that all of them stay visible.
 */
export function Sidebar() {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const isSmall = useUiStore((s) => s.sidebarCollapsed);
  const toggle = useUiStore((s) => s.toggleSidebar);
  const open = pageOf(pathname);
  const pages = useMenu();
  const parts = [...new Set(pages.map(({ part }) => part))];
  const Arrows = isSmall ? ChevronsRight : ChevronsLeft;
  const whatItDoes = isSmall ? t('Show the names of the pages') : t('Show only the icons');

  return (
    <nav data-tour="sidebar" aria-label={t('Menu')} className={cn('flex shrink-0 flex-col border-e-2 border-sidebar-border bg-sidebar text-sidebar-foreground', isSmall ? 'w-14' : 'w-sidebar')}>
      <div className={cn('flex h-header shrink-0 items-center gap-2', isSmall ? 'justify-center' : 'px-3')}>
        <span aria-hidden className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-sidebar-accent text-sm font-black text-sidebar-accent-foreground">P</span>
        {!isSmall && <b className="truncate text-sm">PharmaSys</b>}
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-px overflow-y-auto px-1.5">
        {parts.map((part, i) => (
          <div key={part} className="flex flex-col gap-px">
            {isSmall ? i > 0 && <span aria-hidden className="mx-2 my-1 border-t border-sidebar-foreground/20" />
              : <span className={cn('px-2 pb-0.5 text-[11px] font-semibold text-sidebar-foreground/70', i > 0 && 'pt-3 compact:pt-1.5')}>{t(part)}</span>}
            {pages.filter((page) => page.part === part).map(({ path, name, icon: Icon }) => (
              <button
                key={path} type="button" aria-current={path === open?.path ? 'page' : undefined} onClick={() => navigate(path)}
                title={isSmall ? t(name) : undefined} aria-label={isSmall ? t(name) : undefined}
                className={cn('flex h-menu shrink-0 items-center gap-2 rounded-md text-start text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  isSmall ? 'justify-center' : 'px-2',
                  path === open?.path ? 'bg-sidebar-accent font-semibold text-sidebar-accent-foreground' : 'hover:bg-sidebar-foreground/10')}
              >
                <Icon className="h-[18px] w-[18px] shrink-0" strokeWidth={2.1} />
                {!isSmall && <span className="truncate">{t(name)}</span>}
              </button>
            ))}
          </div>
        ))}
      </div>
      <button
        type="button" onClick={toggle} title={whatItDoes} aria-label={whatItDoes} aria-expanded={!isSmall}
        className={cn('m-1.5 flex h-menu shrink-0 items-center gap-2.5 rounded-md text-xs text-sidebar-foreground/80 transition-colors hover:bg-sidebar-foreground/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', isSmall ? 'justify-center' : 'px-2')}
      >
        <Arrows className="h-4 w-4 shrink-0" />
        {!isSmall && t('Smaller menu')}
      </button>
    </nav>
  );
}

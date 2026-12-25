import { useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { pageOf, pagesFor, type MenuPage } from '@/lib/menu';
import { resolvePermissions } from '@/lib/permissions';
import { cn } from '@/lib/utils';
import { useAuthStore } from '@/stores/auth.store';

/** The pages that this user may open. */
export function useMenu(): MenuPage[] {
  const user = useAuthStore((s) => s.currentUser);
  return user ? pagesFor(user.role, resolvePermissions(user)) : [];
}

/** Every page with its name. In low windows the entries move closer, so that all of them stay visible. */
export function Sidebar() {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const open = pageOf(pathname);

  return (
    <nav data-tour="sidebar" aria-label={t('Menu')} className="flex w-sidebar shrink-0 flex-col border-e-2 border-sidebar-border bg-sidebar text-sidebar-foreground">
      <div aria-hidden className="flex h-header shrink-0 items-center justify-center">
        <span className="flex h-8 w-8 items-center justify-center rounded-md bg-sidebar-accent text-sm font-black text-sidebar-accent-foreground">P</span>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-1.5 pb-1.5">
        {useMenu().map(({ path, name, icon: Icon }) => (
          <button
            key={path} type="button" aria-current={path === open?.path ? 'page' : undefined} onClick={() => navigate(path)}
            className={cn('flex max-h-16 min-h-11 flex-1 flex-col items-center justify-center gap-0.5 rounded-md px-1 text-[13px] font-semibold leading-tight transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
              path === open?.path ? 'bg-sidebar-accent text-sidebar-accent-foreground' : 'hover:bg-sidebar-foreground/10')}
          >
            <Icon className="h-5 w-5 shrink-0" strokeWidth={2.1} />
            {t(name)}
          </button>
        ))}
      </div>
    </nav>
  );
}

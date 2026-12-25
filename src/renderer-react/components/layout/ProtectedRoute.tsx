import { Navigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { pageOf } from '@/lib/menu';
import { hasAnyPermission, resolvePermissions, type PermissionKey } from '@/lib/permissions';
import { useAuthStore } from '@/stores/auth.store';

interface ProtectedRouteProps {
  children: React.ReactNode;
  /** The page of the menu; it says who may open it. */
  page?: string;
  /** For a page that isn't in the menu. */
  permission?: PermissionKey;
}

/** Leads those who may not open a page back to their first one. */
export function ProtectedRoute({ children, page, permission }: ProtectedRouteProps) {
  const { t } = useTranslation();
  const user = useAuthStore((s) => s.currentUser);
  if (!user) return <Navigate to="/" replace />;

  const may = permission ? [permission] : pageOf(page!)!.may;
  if (!hasAnyPermission(user.role, resolvePermissions(user), may)) {
    toast.error(t('Access denied'));
    return <Navigate to="/" replace />;
  }
  return <>{children}</>;
}

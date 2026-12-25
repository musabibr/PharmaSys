import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import {
  AlertTriangle,
  Edit2,
  KeyRound,
  Loader2,
  Lock,
  Plus,
  Power,
  ShieldCheck,
  Users,
  Eye,
  EyeOff,
  Copy,
  Check,
} from 'lucide-react';
import { api } from '@/api';
import { practiceText } from '@/lib/practice';
import type { User } from '@/api/types';
import { RIGHTS, givenOf, presetOf } from '../../../core/common/rights';
import { resolvePermissions } from '@/lib/permissions';
import { useAuthStore } from '@/stores/auth.store';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { ROLE_LABELS } from '@/lib/labels';
import { dayText } from '@/lib/when';
import { UserForm } from './UserForm';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const ROLE_BADGES = { admin: 'default', pharmacist: 'secondary', cashier: 'outline' } as const;

/** What somebody may do, as short as it can be said. */
function MayDo({ user }: { user: User }) {
  const { t, i18n } = useTranslation();
  if (user.role === 'admin') return <>{t('Every page, every right')}</>;
  const permissions = resolvePermissions(user);
  const preset = presetOf(permissions);
  if (preset) return <>{t('The same as {{who}}', { who: t(preset.label) })}</>;
  const given = RIGHTS.filter((right) => givenOf(right, permissions) !== 'none').map((right) => t(right.label));
  const list = given.join(i18n.dir() === 'rtl' ? '، ' : ', ');
  return <span className="line-clamp-2" title={list}>{list || t('Nothing yet')}</span>;
}

// ---------------------------------------------------------------------------
// Loading skeleton
// ---------------------------------------------------------------------------

function UsersSkeleton() {
  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <Skeleton className="h-8 w-48" />
          <Skeleton className="mt-2 h-4 w-64" />
        </div>
        <Skeleton className="h-9 w-28" />
      </div>

      {/* Table */}
      <Card>
        <CardContent className="p-4">
          <div className="space-y-3">
            <Skeleton className="h-10 w-full" />
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-12 w-full" />
            ))}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

// ---------------------------------------------------------------------------
// UsersPage
// ---------------------------------------------------------------------------

export function UsersPage() {
  const { t } = useTranslation();
  const currentUser = useAuthStore((s) => s.currentUser);

  // ── Data state ──────────────────────────────────────────────────────────
  const [users, setUsers] = useState<User[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  /** The user whose form is open, or a new one. */
  const [form, setForm] = useState<User | 'new' | null>(null);

  // ── Reset Password dialog state ─────────────────────────────────────────
  const [resetDialogOpen, setResetDialogOpen] = useState(false);
  const [resetTargetUser, setResetTargetUser] = useState<User | null>(null);
  const [resetNewPassword, setResetNewPassword] = useState('');
  const [resetConfirmPassword, setResetConfirmPassword] = useState('');
  const [resetError, setResetError] = useState<string | null>(null);
  const [resetSubmitting, setResetSubmitting] = useState(false);

  // ── Deactivation confirmation dialog state ──────────────────────────────
  const [deactivateDialogOpen, setDeactivateDialogOpen] = useState(false);
  const [deactivateTargetUser, setDeactivateTargetUser] = useState<User | null>(null);
  const [deactivateSubmitting, setDeactivateSubmitting] = useState(false);

  // ── Password visibility toggles ──────────────────────────────────────
  const [showResetNewPassword, setShowResetNewPassword] = useState(false);
  const [showResetConfirmPassword, setShowResetConfirmPassword] = useState(false);

  // ── Credentials success dialog (after create / reset) ────────────────
  const [credentialsDialogOpen, setCredentialsDialogOpen] = useState(false);
  const [credentialsInfo, setCredentialsInfo] = useState<{ username: string; password: string; isReset: boolean } | null>(null);
  const [copiedField, setCopiedField] = useState<string | null>(null);

  // ── Fetch users ─────────────────────────────────────────────────────────
  const fetchUsers = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await api.users.getAll();
      setUsers(Array.isArray(data) ? data : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Failed to load users'));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    fetchUsers();
  }, [fetchUsers]);

  // ── Copy to clipboard helper ────────────────────────────────────────────
  async function copyToClipboard(text: string, field: string) {
    try {
      await navigator.clipboard.writeText(practiceText(text, t));
      setCopiedField(field);
      setTimeout(() => setCopiedField(null), 2000);
    } catch {
      toast.error(t('Failed to copy'));
    }
  }

  // ── Open Reset Password dialog ──────────────────────────────────────────
  function openResetPasswordDialog(user: User) {
    setResetTargetUser(user);
    setResetNewPassword('');
    setResetConfirmPassword('');
    setResetError(null);
    setShowResetNewPassword(false);
    setShowResetConfirmPassword(false);
    setResetDialogOpen(true);
  }

  // ── Submit Reset Password ───────────────────────────────────────────────
  async function handleSubmitResetPassword(e: React.FormEvent) {
    e.preventDefault();
    setResetError(null);

    if (!resetNewPassword) {
      setResetError(t('Password is required'));
      return;
    }
    if (resetNewPassword.length < 8) {
      setResetError(t('Password must be at least 8 characters'));
      return;
    }
    if (resetNewPassword !== resetConfirmPassword) {
      setResetError(t('Passwords do not match'));
      return;
    }

    setResetSubmitting(true);
    try {
      await api.users.resetPassword(resetTargetUser!.id, resetNewPassword);
      setResetDialogOpen(false);
      setCredentialsInfo({ username: resetTargetUser!.username, password: resetNewPassword, isReset: true });
      setCredentialsDialogOpen(true);
    } catch (err) {
      setResetError(err instanceof Error ? err.message : t('Failed to reset password'));
    } finally {
      setResetSubmitting(false);
    }
  }

  // ── Toggle active status ────────────────────────────────────────────────
  function handleToggleActive(user: User) {
    if (user.id === currentUser?.id) {
      toast.error(t('You cannot deactivate your own account'));
      return;
    }

    if (user.is_active === 1) {
      // Deactivating — show confirmation dialog
      setDeactivateTargetUser(user);
      setDeactivateDialogOpen(true);
    } else {
      // Reactivating — no confirmation needed
      performToggleActive(user);
    }
  }

  async function performToggleActive(user: User) {
    const newStatus = user.is_active === 1 ? 0 : 1;
    try {
      await api.users.update(user.id, { is_active: newStatus });
      toast.success(
        newStatus === 1
          ? t('User activated successfully')
          : t('User deactivated successfully')
      );
      await fetchUsers();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('Failed to update user status'));
    }
  }

  async function handleConfirmDeactivate() {
    if (!deactivateTargetUser) return;
    setDeactivateSubmitting(true);
    try {
      await api.users.update(deactivateTargetUser.id, { is_active: 0 });
      toast.success(t('User deactivated successfully'));
      setDeactivateDialogOpen(false);
      await fetchUsers();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('Failed to update user status'));
    } finally {
      setDeactivateSubmitting(false);
    }
  }

  // ── Unlock account ──────────────────────────────────────────────────────
  async function handleUnlockAccount(user: User) {
    try {
      await api.users.unlockAccount(user.id);
      toast.success(t('Account unlocked successfully'));
      await fetchUsers();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('Failed to unlock account'));
    }
  }

  // ── Loading state ───────────────────────────────────────────────────────
  if (loading && users.length === 0) {
    return <UsersSkeleton />;
  }

  // ── Error state ─────────────────────────────────────────────────────────
  if (error && users.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-20 text-muted-foreground">
        <AlertTriangle className="mb-3 h-12 w-12 text-destructive" />
        <p className="text-lg font-medium">{error}</p>
        <button
          onClick={fetchUsers}
          className="mt-4 text-sm text-primary underline hover:no-underline"
        >
          {t('Try again')}
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* ── Users Table ────────────────────────────────────────────────────── */}
      <Card data-tour="users-list">
        <CardHeader className="pb-3">
          <div className="flex items-center gap-2">
            <Users className="h-5 w-5 text-muted-foreground" />
            <CardTitle className="text-base">{t('Users')}</CardTitle>
            <Badge variant="secondary" className="ms-1">
              {users.length}
            </Badge>
            {loading && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
            <Button onClick={() => setForm('new')} className="ms-auto gap-1.5" data-tour="users-add">
              <Plus className="h-4 w-4" />
              {t('New User')}
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          {users.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-12 text-muted-foreground">
              <Users className="mb-3 h-10 w-10" />
              <p className="text-sm font-medium">{t('No users found')}</p>
            </div>
          ) : (
            <Table className="sticky-col">
              <TableHeader>
                <TableRow>
                  <TableHead className="w-10">#</TableHead>
                  <TableHead>{t('Username')}</TableHead>
                  <TableHead>{t('Full Name')}</TableHead>
                  <TableHead>{t('Role')}</TableHead>
                  <TableHead>{t('May do')}</TableHead>
                  <TableHead>{t('Status')}</TableHead>
                  <TableHead>{t('Created')}</TableHead>
                  <TableHead className="text-end">{t('Actions')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {users.map((user, index) => (
                  <TableRow key={user.id}>
                    <TableCell className="tabular-nums text-muted-foreground">{index + 1}</TableCell>
                    {/* Username */}
                    <TableCell className="font-medium">
                      {user.username}
                      {user.id === currentUser?.id && (
                        <Badge variant="outline" className="ms-2 text-[10px]">
                          {t('You')}
                        </Badge>
                      )}
                    </TableCell>

                    {/* Full Name */}
                    <TableCell>{user.full_name}</TableCell>

                    {/* Role */}
                    <TableCell>
                      <Badge variant={ROLE_BADGES[user.role]}>
                        {t(ROLE_LABELS[user.role])}
                      </Badge>
                    </TableCell>

                    <TableCell className="max-w-md whitespace-normal text-xs"><MayDo user={user} /></TableCell>

                    {/* Status */}
                    <TableCell>
                      <Badge variant={user.is_active === 1 ? 'success' : 'destructive'}>
                        {user.is_active === 1 ? t('Active') : t('Inactive')}
                      </Badge>
                    </TableCell>

                    {/* Created */}
                    <TableCell className="whitespace-nowrap text-muted-foreground">
                      {dayText(user.created_at)}
                    </TableCell>

                    {/* Actions */}
                    <TableCell>
                      <div className="flex items-center justify-end gap-1">
                        {/* Edit */}
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-9 w-9"
                          onClick={() => setForm(user)}
                          title={t('Edit User')}
                        >
                          <Edit2 className="h-4 w-4" />
                        </Button>

                        {/* Reset Password */}
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-9 w-9"
                          onClick={() => openResetPasswordDialog(user)}
                          title={t('Reset Password')}
                        >
                          <KeyRound className="h-4 w-4" />
                        </Button>

                        {/* Unlock Account */}
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-9 w-9"
                          onClick={() => handleUnlockAccount(user)}
                          title={t('Unlock Account')}
                        >
                          <Lock className="h-4 w-4" />
                        </Button>

                        {/* Toggle Active/Inactive */}
                        <Button
                          variant="ghost"
                          size="icon"
                          className={
                            user.is_active === 1
                              ? 'h-9 w-9 text-destructive hover:text-destructive'
                              : 'h-9 w-9 text-success hover:text-success'
                          }
                          onClick={() => handleToggleActive(user)}
                          disabled={user.id === currentUser?.id}
                          title={user.is_active === 1 ? t('Deactivate') : t('Reactivate')}
                        >
                          <Power className="h-4 w-4" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {form && (
        <UserForm
          user={form === 'new' ? null : form} users={users}
          onClose={() => setForm(null)} onSaved={fetchUsers}
          onCreated={(username, password) => { setCredentialsInfo({ username, password, isReset: false }); setCredentialsDialogOpen(true); }}
        />
      )}

      {/* ── Reset Password Dialog ──────────────────────────────────────────── */}
      <Dialog open={resetDialogOpen} onOpenChange={setResetDialogOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <KeyRound className="h-5 w-5" />
              {t('Reset Password')}
            </DialogTitle>
            <DialogDescription>
              {t('Set a new password for')} <strong>{resetTargetUser?.full_name}</strong> (
              {resetTargetUser?.username})
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleSubmitResetPassword}>
            <div className="space-y-4 py-2">
              {/* New Password */}
              <div className="space-y-1.5">
                <Label htmlFor="reset-new-pw">
                  {t('New Password')} <span className="text-destructive">*</span>
                </Label>
                <div className="relative">
                  <Input
                    id="reset-new-pw"
                    type={showResetNewPassword ? 'text' : 'password'}
                    value={resetNewPassword}
                    onChange={(e) => setResetNewPassword(e.target.value)}
                    placeholder={t('Minimum 8 characters')}
                    autoComplete="new-password"
                    className="pe-9"
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="absolute end-0 top-0 h-9 w-9 text-muted-foreground hover:text-foreground"
                    onClick={() => setShowResetNewPassword(!showResetNewPassword)}
                    tabIndex={-1}
                  >
                    {showResetNewPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </Button>
                </div>
              </div>

              {/* Confirm Password */}
              <div className="space-y-1.5">
                <Label htmlFor="reset-confirm-pw">
                  {t('Confirm Password')} <span className="text-destructive">*</span>
                </Label>
                <div className="relative">
                  <Input
                    id="reset-confirm-pw"
                    type={showResetConfirmPassword ? 'text' : 'password'}
                    value={resetConfirmPassword}
                    onChange={(e) => setResetConfirmPassword(e.target.value)}
                    placeholder={t('Re-enter new password')}
                    autoComplete="new-password"
                    className="pe-9"
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="absolute end-0 top-0 h-9 w-9 text-muted-foreground hover:text-foreground"
                    onClick={() => setShowResetConfirmPassword(!showResetConfirmPassword)}
                    tabIndex={-1}
                  >
                    {showResetConfirmPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </Button>
                </div>
              </div>

              {/* Error */}
              {resetError && (
                <p className="text-sm text-destructive">{resetError}</p>
              )}
            </div>

            <DialogFooter className="pt-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setResetDialogOpen(false)}
              >
                {t('Cancel')}
              </Button>
              <Button type="submit" disabled={resetSubmitting}>
                {resetSubmitting && <Loader2 className="me-2 h-4 w-4 animate-spin" />}
                {t('Reset Password')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* ── Deactivation Confirmation Dialog ───────────────────────────────── */}
      <Dialog open={deactivateDialogOpen} onOpenChange={setDeactivateDialogOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-destructive">
              <AlertTriangle className="h-5 w-5" />
              {t('Deactivate User')}
            </DialogTitle>
            <DialogDescription>
              {t('Are you sure you want to deactivate')}{' '}
              <strong>{deactivateTargetUser?.full_name}</strong> ({deactivateTargetUser?.username})?
            </DialogDescription>
          </DialogHeader>

          <div className="rounded-md border border-destructive/20 bg-destructive/5 p-3">
            <p className="text-sm text-destructive">
              {t('This user will no longer be able to log in to the system.')}
            </p>
          </div>

          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setDeactivateDialogOpen(false)}
            >
              {t('Cancel')}
            </Button>
            <Button
              variant="destructive"
              onClick={handleConfirmDeactivate}
              disabled={deactivateSubmitting}
            >
              {deactivateSubmitting && <Loader2 className="me-2 h-4 w-4 animate-spin" />}
              {t('Deactivate')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Credentials Success Dialog ──────────────────────────────────────── */}
      <Dialog open={credentialsDialogOpen} onOpenChange={setCredentialsDialogOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <ShieldCheck className="h-5 w-5 text-success" />
              {credentialsInfo?.isReset ? t('Password Reset Successfully') : t('User Created Successfully')}
            </DialogTitle>
            <DialogDescription>
              {credentialsInfo?.isReset
                ? t('Save the new password — it cannot be viewed again.')
                : t('Save these credentials — the password cannot be viewed again.')}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 py-2">
            {/* Username */}
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">{t('Username')}</Label>
              <div className="flex items-center gap-2 rounded-md border bg-muted/50 px-3 py-2">
                <code className="flex-1 text-sm font-medium">{credentialsInfo?.username}</code>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7 shrink-0"
                  onClick={() => copyToClipboard(credentialsInfo?.username || '', 'username')}
                >
                  {copiedField === 'username' ? (
                    <Check className="h-3.5 w-3.5 text-success" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                </Button>
              </div>
            </div>

            {/* Password */}
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">{t('Password')}</Label>
              <div className="flex items-center gap-2 rounded-md border bg-muted/50 px-3 py-2">
                <code className="flex-1 text-sm font-medium">{credentialsInfo?.password}</code>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7 shrink-0"
                  onClick={() => copyToClipboard(credentialsInfo?.password || '', 'password')}
                >
                  {copiedField === 'password' ? (
                    <Check className="h-3.5 w-3.5 text-success" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                </Button>
              </div>
            </div>
          </div>

          <DialogFooter>
            <Button onClick={() => setCredentialsDialogOpen(false)} className="w-full">
              {t('Done')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

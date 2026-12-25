import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Check, ChevronDown, Eye, EyeOff, Loader2, Minus, ShieldCheck, UserCog } from 'lucide-react';
import { RIGHTS, RIGHT_GROUPS, PRESETS, give, givenOf, samePermissions, take, type Right, type RightGroup } from '../../../core/common/rights';
import { api } from '@/api';
import type { User, UserRole } from '@/api/types';
import { ALL_PERMISSION_KEYS, PERMISSION_REGISTRY, resolvePermissions, type PermissionKey } from '@/lib/permissions';
import { ROLE_LABELS } from '@/lib/labels';
import { seenBy } from '@/lib/menu';
import { cn } from '@/lib/utils';
import { useAuthStore } from '@/stores/auth.store';
import { Button } from '@/components/ui/button';
import { Choice } from '@/components/ui/choice';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { emptyForm, formOf, permissionList, savedForm, withRole, type UserFormState } from './user-form';

const COLUMNS: RightGroup[][] = [['till'], ['stock', 'purchases'], ['shop']];
const ENTRIES = new Map(PERMISSION_REGISTRY.flatMap((group) => group.permissions).map((entry) => [entry.key, entry]));

type Permissions = ReadonlySet<PermissionKey>;

/** One plain sentence with its tick: all of it, a dash for some of it, or nothing. */
function RightRow({ right, permissions, onChange }: { right: Right; permissions: Permissions; onChange: (permissions: Permissions) => void }) {
  const { t } = useTranslation();
  const given = givenOf(right, permissions);
  return (
    <button
      type="button" role="checkbox" aria-checked={given === 'some' ? 'mixed' : given === 'all'}
      onClick={() => onChange(given === 'all' ? take(permissions, right.id) : give(permissions, right.id))}
      className="flex min-h-9 w-full items-start gap-2.5 rounded-md px-2 py-1.5 text-start hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
    >
      <span className={cn('mt-px flex h-5 w-5 shrink-0 items-center justify-center rounded border', given === 'none' ? 'border-muted-foreground/50' : 'border-primary bg-primary text-primary-foreground')}>
        {given === 'all' && <Check className="h-4 w-4" strokeWidth={3} />}
        {given === 'some' && <Minus className="h-4 w-4" strokeWidth={3} />}
      </span>
      <span className="min-w-0">
        <span className="text-sm font-medium leading-5">{t(right.label)}</span>
        {given === 'some' && <span className="ms-1.5 text-xs text-amber-700 dark:text-amber-400">{t('some of it')}</span>}
        {right.about && <span className="block text-xs leading-4 text-muted-foreground">{t(right.about)}</span>}
      </span>
    </button>
  );
}

/** Every single permission, below the sentence it belongs to. */
function ExactRights({ permissions, onChange }: { permissions: Permissions; onChange: (permissions: Permissions) => void }) {
  const { t } = useTranslation();
  const toggle = (key: PermissionKey) => {
    const next = new Set(permissions);
    if (!next.delete(key)) next.add(key);
    onChange(next);
  };
  return (
    <div className="columns-2 gap-4">
      {RIGHTS.map(({ id, label, keys }) => (
        <section key={id} className="mb-3 break-inside-avoid rounded-md border p-2">
          <h4 className="px-1 pb-1 text-sm font-semibold">{t(label)}</h4>
          {keys.map((key) => (
            <label key={key} className="flex min-h-9 cursor-pointer items-center gap-3 rounded px-1 py-1 hover:bg-muted">
              <Switch className="me-2" checked={permissions.has(key)} onCheckedChange={() => toggle(key)} />
              <span className="min-w-0 text-xs">
                <span className="block font-medium">{t(ENTRIES.get(key)!.label)}</span>
                <span className="block text-muted-foreground">{t(ENTRIES.get(key)!.description)}</span>
              </span>
            </label>
          ))}
        </section>
      ))}
    </div>
  );
}

interface UserFormProps {
  /** Null for a new one. */
  user: User | null;
  users: User[];
  onClose: () => void;
  onSaved: () => void;
  onCreated: (username: string, password: string) => void;
}

/** A new user, or one that is changed: who it is, and in plain sentences what they may do. */
export function UserForm({ user, users, onClose, onSaved, onCreated }: UserFormProps) {
  const { t } = useTranslation();
  const isSelf = useAuthStore((s) => s.currentUser?.id) === user?.id;
  const [opened] = useState(() => (user ? formOf(user) : emptyForm()));
  const [form, setForm] = useState<UserFormState>(opened);
  const [exact, setExact] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const first = useRef<HTMLInputElement>(null);

  const update = (patch: Partial<UserFormState>) => { setError(''); setForm((now) => ({ ...now, ...patch })); };
  const setPermissions = (permissions: Permissions) => update({ permissions });
  const isAdmin = form.role === 'admin';
  const name = form.full_name.trim();
  const others = users.filter((one) => one.id !== user?.id && one.role !== 'admin' && one.is_active === 1);

  const problem = () => {
    if (!name) return t('Full name is required');
    if (!form.username.trim()) return t('Username is required');
    if (!user && !form.password) return t('Password is required');
    if (!user && form.password.length < 8) return t('Password must be at least 8 characters');
    return '';
  };

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const wrong = problem();
    if (wrong) return setError(wrong);
    setSaving(true);
    try {
      if (user) {
        const changes = savedForm(user, form, isSelf);
        const saved = changes ? await api.users.update(user.id, changes) : user;
        // One's own new name shows at once.
        if (isSelf) useAuthStore.setState({ currentUser: saved });
        toast.success(t('User updated successfully'));
      } else {
        const username = form.username.trim();
        await api.users.create({ username, full_name: name, password: form.password, role: form.role, permissions: permissionList(form) } as Partial<User> & { password: string });
        onCreated(username, form.password);
      }
      onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Failed to save user'));
      setSaving(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent
        className="flex max-h-[calc(100vh-1.5rem)] max-w-5xl flex-col gap-0 p-0"
        onOpenAutoFocus={(e) => { e.preventDefault(); first.current?.focus(); }}
        onInteractOutside={(e) => { if (form !== opened) e.preventDefault(); }}
      >
        <DialogHeader className="px-6 pb-3 pt-4">
          <DialogTitle className="flex items-center gap-2"><UserCog className="h-5 w-5" />{user ? t('Edit User') : t('New User')}</DialogTitle>
          <DialogDescription className="sr-only">{t('Who it is, and what this person may do')}</DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-6 pb-3">
            <div className="flex flex-wrap items-end gap-3">
              <div className="min-w-44 flex-1 space-y-1">
                <Label htmlFor="user-fullname">{t('Full Name')}</Label>
                <Input id="user-fullname" ref={first} value={form.full_name} onChange={(e) => update({ full_name: e.target.value })} autoComplete="off" maxLength={100} />
              </div>
              <div className="min-w-36 flex-1 space-y-1">
                <Label htmlFor="user-username">{t('Username')}</Label>
                <Input
                  id="user-username" dir="ltr" className="text-start" value={form.username} disabled={!!user} maxLength={50} autoComplete="off"
                  title={user ? t('Username cannot be changed after creation') : undefined} onChange={(e) => update({ username: e.target.value })}
                />
              </div>
              {!user && (
                <div className="min-w-40 flex-1 space-y-1">
                  <Label htmlFor="user-password">{t('Password')}</Label>
                  <div className="relative">
                    <Input
                      id="user-password" type={showPassword ? 'text' : 'password'} value={form.password} className="pe-9"
                      placeholder={t('Minimum 8 characters')} autoComplete="new-password" onChange={(e) => update({ password: e.target.value })}
                    />
                    <button
                      type="button" aria-label={t('Show password')} aria-pressed={showPassword} onClick={() => setShowPassword(!showPassword)}
                      className="absolute inset-y-0 end-0 flex w-9 items-center justify-center rounded text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                    >
                      {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>
              )}
              <fieldset aria-label={t('Role')} disabled={isSelf} title={isSelf ? t('You cannot change your own role') : undefined} className="space-y-1">
                <Label>{t('Role')}</Label>
                <div className="flex gap-1.5">
                  {(['cashier', 'pharmacist', 'admin'] as UserRole[]).map((role) => (
                    <Choice key={role} chosen={form.role === role} className="px-3" onClick={() => { setError(''); setForm((now) => withRole(now, role)); }}>{t(ROLE_LABELS[role])}</Choice>
                  ))}
                </div>
              </fieldset>
              {user && (
                <label className="flex h-9 cursor-pointer items-center gap-2 text-sm">
                  <Switch className="ms-1" checked={form.is_active} disabled={isSelf} onCheckedChange={(is_active) => update({ is_active })} />
                  {t('May log in')}
                </label>
              )}
            </div>

            {isAdmin ? (
              <p className="flex items-center gap-3 rounded-md border bg-muted/40 p-4 text-sm">
                <ShieldCheck className="h-6 w-6 shrink-0 text-primary" />
                {t('An administrator may do everything and sees every page, also the settings and the other users. Nothing has to be chosen.')}
              </p>
            ) : (
              <>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t pt-3">
                  <h3 className="me-auto text-base font-semibold">{name ? t('What may {{name}} do?', { name }) : t('What may this person do?')}</h3>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-sm text-muted-foreground">{t('The same as')}</span>
                    {PRESETS.map(({ id, label, permissions }) => (
                      <Choice key={id} chosen={samePermissions(permissions, form.permissions)} className="px-3" onClick={() => setPermissions(permissions)}>{t(label)}</Choice>
                    ))}
                    {others.length > 0 && (
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button type="button" variant="outline" className="h-9 gap-1 px-3">{t('another user')}<ChevronDown className="h-4 w-4" /></Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="max-h-72 overflow-y-auto">
                          {others.map((other) => (
                            <DropdownMenuItem key={other.id} className="min-h-9 gap-2" onSelect={() => setPermissions(resolvePermissions(other))}>
                              <bdi>{other.full_name}</bdi><span className="text-xs text-muted-foreground">{t(ROLE_LABELS[other.role])}</span>
                            </DropdownMenuItem>
                          ))}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    )}
                  </div>
                </div>

                <div className="grid gap-x-4 md:grid-cols-3">
                  {COLUMNS.map((groups) => (
                    <div key={groups[0]} className="space-y-2">
                      {groups.map((group) => (
                        <section key={group}>
                          <h4 className="px-2 pb-0.5 text-xs font-semibold text-muted-foreground">{t(RIGHT_GROUPS[group])}</h4>
                          {RIGHTS.filter((right) => right.group === group).map((right) => (
                            <RightRow key={right.id} right={right} permissions={form.permissions} onChange={setPermissions} />
                          ))}
                        </section>
                      ))}
                    </div>
                  ))}
                </div>

                <button
                  type="button" aria-expanded={exact} onClick={() => setExact(!exact)}
                  className="flex min-h-9 items-center gap-1.5 rounded-md px-2 text-sm text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                >
                  <ChevronDown className={cn('h-4 w-4 transition-transform', exact && 'rotate-180')} />
                  {t('Exact rights, for special cases')}
                  <span className="tabular-nums">({permissionList(form).length}/{ALL_PERMISSION_KEYS.length})</span>
                </button>
                {exact && <ExactRights permissions={form.permissions} onChange={setPermissions} />}
              </>
            )}
          </div>

          <DialogFooter className="items-center gap-3 border-t px-6 py-3">
            <div className="me-auto min-w-0 text-start text-sm" aria-live="polite">
              {error ? <p role="alert" className="text-destructive">{error}</p> : !isAdmin && <Sees form={form} name={name} />}
            </div>
            <Button type="button" variant="outline" className="h-10" onClick={onClose}>{t('Cancel')}</Button>
            <Button type="submit" className="h-11 min-w-28" disabled={saving}>
              {saving && <Loader2 className="me-2 h-4 w-4 animate-spin" />}{user ? t('Save') : t('Create')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** The pages somebody will find in the menu, by the rules of the menu. */
function Sees({ form, name }: { form: UserFormState; name: string }) {
  const { t, i18n } = useTranslation();
  const pages = seenBy(form.role, new Set(form.permissions)).map((page) => t(page)).join(i18n.dir() === 'rtl' ? '، ' : ', ');
  if (!pages) return <p className="text-amber-700 dark:text-amber-400">{t('Nothing is ticked: this person could log in, but would see no page.')}</p>;
  return <p><span className="text-muted-foreground">{name ? t('{{name}} sees:', { name }) : t('This person sees:')}</span> {pages}</p>;
}

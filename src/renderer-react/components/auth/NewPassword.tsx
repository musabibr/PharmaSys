import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Loader2 } from 'lucide-react';
import { api } from '@/api';
import { Button } from '@/components/ui/button';
import { useAuthStore } from '@/stores/auth.store';
import { PasswordField } from './PasswordField';

/** For someone who logged in with a password that somebody else gave them. */
export function NewPassword({ current, onCancel }: { current: string; onCancel: () => void }) {
  const { t } = useTranslation();
  const completeLogin = useAuthStore((s) => s.completeLogin);
  const name = useAuthStore((s) => s.currentUser?.full_name ?? '');
  const [password, setPassword] = useState('');
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (password.length < 8) return setProblem(t('Password must be at least 8 characters'));
    if (password === current) return setProblem(t('Choose another password than the one you were given.'));
    setBusy(true);
    setProblem('');
    try {
      await api.auth.changePassword(current, password);
      toast.success(t('Password changed successfully'));
      completeLogin(); // leaves the login page
    } catch (err) {
      setProblem(err instanceof Error ? err.message : t('Password change failed'));
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      <div>
        <h1 className="text-2xl font-bold">{t('Choose your own password')}</h1>
        <p className="text-sm text-muted-foreground">
          {t('{{name}}, somebody else knows the password you just used. From now on only you know it.', { name })}
        </p>
      </div>
      <PasswordField
        id="change-new-password" label={t('New password, at least 8 characters')} value={password} onChange={setPassword}
        shown autoFocus autoComplete="new-password" disabled={busy}
      />
      {problem && <p role="alert" className="text-sm font-medium text-destructive">{problem}</p>}
      <div className="flex gap-2">
        <Button type="submit" className="h-11 flex-1 text-base" disabled={busy}>
          {busy && <Loader2 className="me-2 h-4 w-4 animate-spin" />}{t('Save and start')}
        </Button>
        <Button type="button" variant="outline" className="h-11" onClick={onCancel} disabled={busy}>{t('Cancel')}</Button>
      </div>
    </form>
  );
}

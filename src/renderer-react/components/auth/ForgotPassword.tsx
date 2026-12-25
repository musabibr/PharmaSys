import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Loader2 } from 'lucide-react';
import { api } from '@/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { PasswordField } from './PasswordField';

/** A new password for someone who can answer the security question. */
export function ForgotPassword({ username: known, onClose }: { username: string; onClose: () => void }) {
  const { t } = useTranslation();
  const [username, setUsername] = useState(known);
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState('');
  const [password, setPassword] = useState('');
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (!username.trim()) return setProblem(t('Please enter your username'));
    if (question && !answer.trim()) return setProblem(t('Please enter your answer'));
    if (question && password.length < 8) return setProblem(t('Password must be at least 8 characters'));
    setBusy(true);
    setProblem('');
    try {
      if (question) {
        await api.auth.resetPasswordWithSecurityAnswer(username.trim(), answer.trim(), password);
        toast.success(t('New password saved. Log in with it.'));
        onClose();
        return;
      }
      const found = await api.auth.getSecurityQuestion(username.trim());
      if (found?.question) setQuestion(found.question);
      else setProblem(t('There is no security question for this username. Ask an administrator for a new password: Settings → Users, then "Reset Password".'));
    } catch (err) {
      setProblem(err instanceof Error ? err.message : t('Password reset failed'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} onKeyDown={(e) => { if (e.key === 'Escape' && !busy) onClose(); }} className="space-y-4" noValidate>
      <div>
        <h1 className="text-2xl font-bold">{t('Forgot the password?')}</h1>
        <p className="text-sm text-muted-foreground">{t('Answer your security question and choose a new password.')}</p>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="forgot-username">{t('Username')}</Label>
        <Input
          id="forgot-username" value={username} autoFocus autoComplete="username" autoCapitalize="off" spellCheck={false}
          onChange={(e) => { setUsername(e.target.value); setQuestion(''); setProblem(''); }}
          disabled={busy} className="h-11 text-base"
        />
      </div>
      {question && (
        <>
          <div className="space-y-1.5">
            <Label htmlFor="forgot-answer">{t(question)}</Label>
            <Input id="forgot-answer" value={answer} autoFocus onChange={(e) => setAnswer(e.target.value)} disabled={busy} className="h-11 text-base" />
          </div>
          <PasswordField
            id="forgot-new-password" label={t('New password, at least 8 characters')} value={password} onChange={setPassword}
            shown autoComplete="new-password" disabled={busy}
          />
        </>
      )}
      {problem && <p role="alert" className="text-sm font-medium text-destructive">{problem}</p>}
      <div className="flex gap-2">
        <Button type="submit" className="h-11 flex-1 text-base" disabled={busy}>
          {busy && <Loader2 className="me-2 h-4 w-4 animate-spin" />}{question ? t('Save the new password') : t('Next')}
        </Button>
        <Button type="button" variant="outline" className="h-11" onClick={onClose} disabled={busy}>{t('Cancel')}</Button>
      </div>
    </form>
  );
}

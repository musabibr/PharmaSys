import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Loader2 } from 'lucide-react';
import { api } from '@/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { rememberUser } from '@/lib/known-users';
import { SECURITY_QUESTIONS } from '@/lib/security-questions';
import { useAuthStore } from '@/stores/auth.store';
import { PasswordField } from './PasswordField';

/** A new database has one administrator, with this password until the owner chooses one. */
const USERNAME = 'admin';
const FIRST_PASSWORD = 'admin123';

/** The owner sets up the shop, instead of being told a password that everybody knows. */
export function FirstStart({ onLogin }: { onLogin: () => void }) {
  const { t } = useTranslation();
  const login = useAuthStore((s) => s.login);
  const [shop, setShop] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [question, setQuestion] = useState(SECURITY_QUESTIONS[0]);
  const [answer, setAnswer] = useState('');
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (!name.trim()) return setProblem(t('Type your name'));
    if (password.length < 8) return setProblem(t('Password must be at least 8 characters'));
    if (password === FIRST_PASSWORD) return setProblem(t('Everybody knows this password. Choose another one.'));
    if (!answer.trim()) return setProblem(t('Answer the question. It is the only way back in if you forget the password.'));
    setBusy(true);
    setProblem('');
    try {
      const signedIn = await api.auth.login(USERNAME, FIRST_PASSWORD);
      if ('error' in signedIn) throw new Error(signedIn.error);
      const { id } = 'user' in signedIn ? (signedIn as unknown as { user: { id: number } }).user : signedIn;
      await api.users.update(id, { full_name: name.trim() });
      await api.auth.setSecurityQuestion(question, answer.trim());
      if (shop.trim()) await api.settings.set('business_name', shop.trim());
      // Last: if one of the others fails, this page can simply be sent again.
      await api.auth.changePassword(FIRST_PASSWORD, password);
      const user = await login(USERNAME, password); // leaves this page
      rememberUser(user);
      toast.success(t('Welcome, {{name}}. Next time, log in with the username "admin".', { name: user.full_name }), { duration: 12_000 });
    } catch (err) {
      setProblem(err instanceof Error ? err.message : t('Login failed'));
      setBusy(false);
    }
  }

  const text = (id: string, label: string, value: string, set: (v: string) => void, autoFocus = false) => (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} value={value} onChange={(e) => set(e.target.value)} autoFocus={autoFocus} disabled={busy} maxLength={100} className="h-11 text-base" />
    </div>
  );

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      <div>
        <h1 className="text-2xl font-bold">{t('Welcome')}</h1>
        <p className="text-sm text-muted-foreground">{t('Set up the account of the owner. It takes a minute.')}</p>
      </div>
      {text('first-shop', t('Name of the pharmacy (printed on receipts)'), shop, setShop, true)}
      {text('first-name', t('Your name'), name, setName)}
      <PasswordField
        id="first-password" label={t('Choose a password, at least 8 characters')} value={password} onChange={setPassword}
        shown autoComplete="new-password" disabled={busy}
      />
      <div className="space-y-1.5">
        <Label htmlFor="first-answer">{t('If you forget the password, you will be asked:')}</Label>
        <Select value={question} onValueChange={setQuestion} disabled={busy}>
          <SelectTrigger><SelectValue /></SelectTrigger>
          <SelectContent>{SECURITY_QUESTIONS.map((q) => <SelectItem key={q} value={q}>{t(q)}</SelectItem>)}</SelectContent>
        </Select>
        <Input id="first-answer" value={answer} onChange={(e) => setAnswer(e.target.value)} placeholder={t('Your answer')} disabled={busy} className="h-11 text-base" />
      </div>
      {problem && <p role="alert" className="text-sm font-medium text-destructive">{problem}</p>}
      <Button type="submit" className="h-11 w-full text-base" disabled={busy}>
        {busy && <Loader2 className="me-2 h-4 w-4 animate-spin" />}{t('Create the account and start')}
      </Button>
      <Button type="button" variant="ghost" size="sm" className="w-full" onClick={onLogin} disabled={busy}>{t('I already have a username')}</Button>
    </form>
  );
}

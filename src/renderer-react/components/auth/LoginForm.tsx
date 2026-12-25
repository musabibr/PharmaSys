import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Loader2 } from 'lucide-react';
import { api } from '@/api';
import type { User } from '@/api/types';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { byName, clock, knownUsers, updateKnownUsers, type KnownUser } from '@/lib/known-users';
import { ROLE_LABELS } from '@/lib/labels';
import { cn } from '@/lib/utils';
import { useAuthStore } from '@/stores/auth.store';
import { PasswordField } from './PasswordField';

const FACES = ['bg-primary text-primary-foreground', 'bg-emerald-700 text-white', 'bg-amber-500 text-black', 'bg-rose-700 text-white', 'bg-violet-700 text-white'];

function Person({ user, place }: { user: KnownUser; place: number }) {
  const { t } = useTranslation();
  return (
    <>
      <span aria-hidden className={cn('flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-lg font-semibold', FACES[place % FACES.length])}>
        {[...user.full_name.trim()][0]?.toUpperCase()}
      </span>
      <span className="min-w-0 flex-1 text-start">
        <bdi className="block truncate font-semibold">{user.full_name}</bdi>
        <span className="block text-xs text-muted-foreground">{t(ROLE_LABELS[user.role])}</span>
      </span>
    </>
  );
}

interface LoginFormProps {
  /** Logged in, but the password has to be replaced first. */
  onNewPassword: (password: string) => void;
  onForgot: (username: string) => void;
  onLoggedIn: (user: User) => void;
}

/** Choose your name, type your password. Whoever is new on this computer types the username too. */
export function LoginForm({ onNewPassword, onForgot, onLoggedIn }: LoginFormProps) {
  const { t } = useTranslation();
  const login = useAuthStore((s) => s.login);
  const [people, setPeople] = useState(() => byName(knownUsers()));
  /** Who was chosen; null: nobody yet; 'other': types the username. */
  const [who, setWho] = useState<KnownUser | 'other' | null>(people.length ? null : 'other');
  const [typed, setTyped] = useState('');
  const [password, setPassword] = useState('');
  const [problem, setProblem] = useState('');
  const [lockedUntil, setLockedUntil] = useState(0);
  const [now, setNow] = useState(Date.now);
  const [busy, setBusy] = useState(false);
  const passwordRef = useRef<HTMLInputElement>(null);
  const usernameRef = useRef<HTMLInputElement>(null);
  const lastRef = useRef<HTMLButtonElement>(null);

  const [last] = useState(() => knownUsers()[0]?.username);
  const user = who === 'other' ? null : who;
  const username = user?.username ?? typed.trim();
  const wait = Math.max(0, Math.ceil((lockedUntil - now) / 1000));

  // Those who left the shop are no longer offered.
  useEffect(() => {
    let closed = false;
    const known = knownUsers().map((u) => u.username);
    if (known.length === 0) return;
    api.auth.getLoginUsers(known).then((answer) => {
      if (closed) return;
      const now = byName(updateKnownUsers(answer));
      setPeople(now);
      setWho((chosen) => {
        if (chosen === 'other') return chosen;
        if (now.length === 0) return 'other';
        return now.find((u) => u.username === chosen?.username) ?? null;
      });
    }).catch(() => {}); // then with the names of last time
    return () => { closed = true; };
  }, []);

  // After a logout, Electron doesn't give the window its focus back by itself.
  const chosen = who === 'other' ? 'other' : who?.username;
  useEffect(() => {
    window.focus();
    const timer = setTimeout(() => {
      // Not if the user was quicker: the password they are typing would end up in the other box.
      if (document.activeElement instanceof HTMLInputElement) return;
      (chosen === 'other' ? usernameRef : chosen ? passwordRef : lastRef).current?.focus();
    }, 50);
    return () => clearTimeout(timer);
  }, [chosen]);

  // Counts down, and looks whether an administrator has helped meanwhile.
  useEffect(() => {
    if (lockedUntil <= Date.now()) return;
    let closed = false;
    const count = setInterval(() => setNow(Date.now()), 500);
    const look = setInterval(() => {
      api.auth.getLoginUsers([username])
        .then(({ users }) => { if (!closed && users[0]?.locked_seconds === 0) setNow(Number.MAX_SAFE_INTEGER); })
        .catch(() => {});
    }, 5_000);
    return () => { closed = true; clearInterval(count); clearInterval(look); };
  }, [lockedUntil, username]);

  useEffect(() => { if (!busy && lockedUntil && wait === 0) { setLockedUntil(0); setProblem(''); } }, [busy, lockedUntil, wait]);

  function choose(next: KnownUser | 'other' | null) {
    setWho(next);
    setPassword('');
    setProblem('');
    setLockedUntil(0);
  }

  function goBack(e: KeyboardEvent) {
    if (e.key !== 'Escape' || !who || busy || people.length === 0) return;
    e.preventDefault();
    choose(null);
  }

  /** The server says only that name or password are wrong. How often one may still try is a question of its own. */
  async function explain(err: unknown) {
    const { message, statusCode } = err as { message?: string; statusCode?: number };
    setProblem(message || t('Login failed'));
    const answer = await api.auth.getLoginUsers([username]).catch(() => null);
    const about = answer?.users[0];
    if (!answer || !about) return;
    if (about.locked_seconds > 0) {
      setNow(Date.now());
      setLockedUntil(Date.now() + about.locked_seconds * 1000);
    } else if (user && statusCode === 401) {
      setProblem(about.tries_left === 1
        ? t('Wrong password for {{name}}. One more wrong password, and you have to wait {{minutes}} minutes.', { name: user.full_name, minutes: answer.lock_minutes })
        : t('Wrong password for {{name}}. You can try {{n}} more times.', { name: user.full_name, n: about.tries_left }));
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (!username) { setProblem(t('Please enter your username')); usernameRef.current?.focus(); return; }
    if (!password) { setProblem(t('Type your password')); passwordRef.current?.focus(); return; }
    setBusy(true);
    setProblem('');
    try {
      const loggedIn = await login(username, password);
      onLoggedIn(loggedIn);
      if (!useAuthStore.getState().isAuthenticated) onNewPassword(password);
    } catch (err) {
      await explain(err);
      setPassword('');
      setTimeout(() => passwordRef.current?.focus());
    } finally {
      setBusy(false);
    }
  }

  if (!who) {
    return (
      <div className="space-y-4">
        <div>
          <h1 className="text-2xl font-bold">{t('Who is working now?')}</h1>
          <p className="text-sm text-muted-foreground">{t('Click your name.')}</p>
        </div>
        <ul className="max-h-[50vh] space-y-2 overflow-y-auto p-1">
          {people.map((person, i) => (
            <li key={person.username}>
              <button
                type="button"
                ref={person.username === last ? lastRef : undefined}
                onClick={() => choose(person)}
                className="flex w-full items-center gap-3 rounded-lg border bg-card p-3 transition-colors hover:border-primary hover:bg-primary/5 focus-visible:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
              >
                <Person user={person} place={i} />
              </button>
            </li>
          ))}
        </ul>
        <Button type="button" variant="ghost" className="w-full" onClick={() => choose('other')}>
          {t('Someone else: type a username')}
        </Button>
      </div>
    );
  }

  return (
    <form onSubmit={submit} onKeyDown={goBack} className="space-y-4" noValidate>
      {user ? (
        <div className="flex items-center gap-3 rounded-lg border bg-card p-3">
          <Person user={user} place={people.indexOf(user)} />
          <Button type="button" variant="outline" size="sm" onClick={() => choose(null)} disabled={busy}>{t('Change user')}</Button>
        </div>
      ) : (
        <>
          <h1 className="text-2xl font-bold">{t('Log in')}</h1>
          <div className="space-y-1.5">
            <Label htmlFor="login-username">{t('Username')}</Label>
            <Input
              ref={usernameRef}
              id="login-username"
              value={typed}
              onChange={(e) => { setTyped(e.target.value); setLockedUntil(0); setProblem(''); }}
              autoComplete="username"
              autoCapitalize="off"
              spellCheck={false}
              disabled={busy}
              className="h-11 text-base"
            />
          </div>
        </>
      )}

      <PasswordField
        ref={passwordRef}
        id="login-password"
        label={t('Password')}
        value={password}
        onChange={setPassword}
        autoComplete="current-password"
        disabled={busy || wait > 0}
      />

      {wait > 0 ? (
        <div role="alert" className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm">
          <p className="font-semibold text-destructive">
            {t('Too many wrong passwords. Try again in')} <bdi className="tabular-nums">{clock(wait)}</bdi>
          </p>
          <p className="mt-1">{t('In a hurry? An administrator can give you a new password under Settings → Users, or use "Forgot the password?".')}</p>
        </div>
      ) : problem && (
        <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm font-medium text-destructive">{problem}</p>
      )}

      <Button type="submit" className="h-11 w-full text-base" disabled={busy || wait > 0}>
        {busy && <Loader2 className="me-2 h-4 w-4 animate-spin" />}{t('Log in')}
      </Button>
      <div className="flex flex-wrap justify-center gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={() => onForgot(username)} disabled={busy}>{t('Forgot the password?')}</Button>
        {!user && people.length > 0 && (
          <Button type="button" variant="ghost" size="sm" onClick={() => choose(null)} disabled={busy}>{t('Back to the names')}</Button>
        )}
      </div>
    </form>
  );
}

import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { Loader2, Lock } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useAuthStore } from '@/stores/auth.store';

/**
 * Covers everything when a session ends by itself. The page underneath stays as
 * it is, so an unfinished sale or invoice is still there after the password.
 */
export function SessionLock() {
  const { t } = useTranslation();
  const currentUser = useAuthStore((s) => s.currentUser);
  const locked = useAuthStore((s) => s.locked);
  const unlock = useAuthStore((s) => s.unlock);
  const logout = useAuthStore((s) => s.logout);
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      await unlock(password); // removes this screen
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Login failed'));
      setPassword('');
      setLoading(false);
    }
  }

  return (
    <DialogPrimitive.Root open>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Content
          className="fixed inset-0 z-[10000] flex min-h-screen items-center justify-center bg-background p-4 focus:outline-none"
          onEscapeKeyDown={(e) => e.preventDefault()}
        >
          <form onSubmit={handleSubmit} className="w-full max-w-sm space-y-4 rounded-lg border bg-card p-6 shadow-lg">
            <div className="flex items-center gap-3">
              <Lock className="h-5 w-5 shrink-0 text-muted-foreground" />
              <div>
                <DialogPrimitive.Title className="text-lg font-semibold">
                  {locked === 'idle' ? t('Locked while you were away') : t('Your session has ended')}
                </DialogPrimitive.Title>
                <DialogPrimitive.Description className="text-sm text-muted-foreground">
                  {t('Enter your password to carry on where you left off.')}
                </DialogPrimitive.Description>
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="unlock-password">
                {t('Password')} ({currentUser?.username})
              </Label>
              <Input
                id="unlock-password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password"
                autoFocus
              />
              {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            </div>

            <Button type="submit" className="w-full" disabled={loading || !password}>
              {loading && <Loader2 className="me-2 h-4 w-4 animate-spin" />}
              {t('Continue')}
            </Button>
            <div className="space-y-1 text-center">
              <Button type="button" variant="ghost" size="sm" onClick={() => void logout()} disabled={loading}>
                {t('Logout')}
              </Button>
              <p className="text-xs text-muted-foreground">{t('Logging out discards what is not saved.')}</p>
            </div>
          </form>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

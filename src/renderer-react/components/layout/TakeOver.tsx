import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Loader2 } from 'lucide-react';
import { api } from '@/api';
import { isolated } from '@/lib/utils';
import { whenText } from '@/lib/when';
import { PasswordField } from '@/components/auth/PasswordField';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

/** Most of the time the main computer is only starting again. */
const WAIT_MS = 30_000;

/** The main computer is broken, and this one keeps a copy: an administrator can go on from it. */
export function TakeOver() {
  const { t } = useTranslation();
  const [from, setFrom] = useState<string | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => { api.copies.getHere().then((here) => setFrom(here?.from ?? null), () => {}); }, WAIT_MS);
    return () => clearTimeout(timer);
  }, []);

  if (!from) return null;
  return (
    <div className="space-y-2 border-t pt-3">
      <p className="text-sm">{t('Is the main computer broken or gone? This computer has a copy of the data from {{when}}.', { when: isolated(whenText(from)) })}</p>
      <Button variant="outline" onClick={() => setOpen(true)}>{t('Go on from the copy…')}</Button>
      {open && <TakeOverDialog from={from} onClose={() => setOpen(false)} />}
    </div>
  );
}

function TakeOverDialog({ from, onClose }: { from: string; onClose: () => void }) {
  const { t } = useTranslation();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [problem, setProblem] = useState('');
  const [state, setState] = useState<'typing' | 'working' | 'done'>('typing');

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (state !== 'typing') return;
    setState('working');
    setProblem('');
    try {
      await api.copies.takeOver(username, password);
      setState('done');
    } catch (err) {
      setProblem((err as Error).message);
      setState('typing');
    }
  }

  return (
    <Dialog open onOpenChange={(isOpen) => { if (!isOpen && state === 'typing') onClose(); }}>
      {/* Above the notice about the lost connection, which is above everything else */}
      <DialogContent className="z-[110] sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('Go on from the copy')}</DialogTitle>
          <DialogDescription>{t('This computer becomes the main one. The others find it by themselves.')}</DialogDescription>
        </DialogHeader>
        {state === 'done' ? (
          <p className="flex items-center gap-2 py-6 font-medium"><Loader2 className="h-5 w-5 animate-spin text-primary" />{t('PharmaSys starts again as the main computer…')}</p>
        ) : (
          <form onSubmit={submit} className="space-y-4">
            <ul className="list-disc space-y-1.5 ps-5 text-sm">
              <li><b>{t('Only if the main computer cannot be used any more today.')}</b> {t('If it is just switched off, switch it on: then nothing is missing.')}</li>
              <li>{t('What was entered after {{when}} is missing and has to be entered again.', { when: isolated(whenText(from)) })}</li>
            </ul>
            <div className="space-y-1.5">
              <Label htmlFor="take-over-user">{t('Username of an administrator')}</Label>
              <Input id="take-over-user" autoFocus value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="off" spellCheck={false} className="h-11 text-base" />
            </div>
            <PasswordField id="take-over-password" label={t('Password')} value={password} onChange={setPassword} />
            {problem && <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">{problem}</p>}
            <DialogFooter className="gap-2">
              <Button type="button" variant="outline" disabled={state === 'working'} onClick={onClose}>{t('Back')}</Button>
              <Button type="submit" disabled={state === 'working' || !username.trim() || !password}>
                {state === 'working' && <Loader2 className="me-1.5 h-4 w-4 animate-spin" />}{t('Go on from the copy')}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { GraduationCap, Moon, Settings, Sun } from 'lucide-react';
import { toast } from 'sonner';
import { api } from '@/api';
import { DeviceSetupForm } from '@/components/setup/DeviceSetupForm';
import { LostConnection } from '@/components/layout/LostConnection';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useConnectionStatus } from '@/hooks/useConnectionStatus';
import { rememberUser } from '@/lib/known-users';
import { chooseLanguageHere } from '@/lib/language';
import { inPractice } from '@/lib/practice';
import { cn } from '@/lib/utils';
import { timeText, weekdayText } from '@/lib/when';
import { useAuthStore } from '@/stores/auth.store';
import { useUiStore } from '@/stores/ui.store';
import { localTimestamp } from '../../../core/common/dates';
import { FirstStart } from './FirstStart';
import { ForgotPassword } from './ForgotPassword';
import { LoginForm } from './LoginForm';
import { NewPassword } from './NewPassword';
import { PracticeEntry } from './PracticeEntry';

/** The side with the name of the shop. Only where there is room for it. */
function Side({ shop }: { shop: string }) {
  const { i18n } = useTranslation();
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 10_000);
    return () => clearInterval(timer);
  }, []);
  return (
    <aside className="relative hidden w-2/5 shrink-0 flex-col justify-end overflow-hidden bg-[#1f4691] p-8 text-white md:flex">
      <svg viewBox="0 0 480 600" preserveAspectRatio="xMidYMin slice" aria-hidden className="absolute inset-0 h-full w-full">
        <path d="M480 0v240A240 240 0 0 1 240 0z" fill="#2f5bb5" /><circle cx="104" cy="392" r="150" fill="#19397c" />
        <g transform="rotate(-38 236 236)">
          <path d="M236 176H136a60 60 0 0 0 0 120h100z" fill="#f9c61f" /><path d="M236 176h100a60 60 0 0 1 0 120H236z" fill="#fff" />
        </g>
        <circle cx="388" cy="356" r="58" fill="#e7352a" /><path d="M347 397l82-82" stroke="#b3241b" strokeWidth="7" />
        <path d="M62 44h34v34h34v34H96v34H62v-34H28V78h34z" fill="#fff" />
      </svg>
      <bdi className="relative text-3xl font-bold [text-wrap:balance]">{shop || 'PharmaSys'}</bdi>
      <time className="relative mt-1">
        {weekdayText(now, i18n.language)} · {timeText(localTimestamp(now))}
      </time>
    </aside>
  );
}

export function LoginPage() {
  const { t, i18n } = useTranslation();
  const isFirstLaunch = useAuthStore((s) => s.isFirstLaunch);
  const shop = useAuthStore((s) => s.shopName);
  const loadAppInfo = useAuthStore((s) => s.loadAppInfo);
  const logout = useAuthStore((s) => s.logout);
  const { theme, toggleTheme } = useUiStore();
  const { mode, lanIp, serverUrl, connected, reason } = useConnectionStatus();

  const [toReplace, setToReplace] = useState<string | null>(null);
  const [forgotOf, setForgotOf] = useState<string | null>(null);
  const [skipSetup, setSkipSetup] = useState(false);
  const [deviceSetup, setDeviceSetup] = useState(false);
  const isOpening = useRef(false);

  // Not only when the app starts: the first administrator may just have left
  useEffect(() => { void loadAppInfo(); }, [loadAppInfo]);

  // A menu that was open at the logout can leave the whole page unclickable.
  useEffect(() => {
    document.body.style.removeProperty('pointer-events');
    document.body.removeAttribute('data-scroll-locked');
  }, []);

  async function practise() {
    if (isOpening.current) return; // clicked twice
    isOpening.current = true;
    try {
      await api.practice.start(i18n.language, theme);
      toast.info(t('Practice opens in a window of its own.'));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setTimeout(() => { isOpening.current = false; }, 2000);
    }
  }

  const lost = mode === 'client' && !connected;
  const address = serverUrl.replace('http://', '');

  let content: JSX.Element;
  if (inPractice()) {
    content = <PracticeEntry />;
  } else if (lost) {
    content = <div role="alert"><LostConnection reason={reason} /></div>;
  } else if (toReplace !== null) {
    content = <NewPassword current={toReplace} onCancel={() => { setToReplace(null); void logout(); }} />;
  } else if (forgotOf !== null) {
    content = <ForgotPassword username={forgotOf} onClose={() => setForgotOf(null)} />;
  } else if (isFirstLaunch && !skipSetup) {
    content = <FirstStart onLogin={() => setSkipSetup(true)} />;
  } else {
    content = <LoginForm onLoggedIn={rememberUser} onNewPassword={setToReplace} onForgot={setForgotOf} />;
  }

  return (
    <div className="flex h-screen bg-background">
      <Side shop={shop} />
      <div className="flex min-w-0 flex-1 flex-col overflow-y-auto">
        <div className="flex justify-end gap-2 p-3">
          <Button type="button" variant="outline" size="sm" onClick={() => chooseLanguageHere(i18n.language === 'ar' ? 'en' : 'ar')}>
            {i18n.language === 'ar' ? 'English' : 'العربية'}
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={toggleTheme}>
            {theme === 'dark' ? <Sun className="me-1.5 h-4 w-4" /> : <Moon className="me-1.5 h-4 w-4" />}
            {theme === 'dark' ? t('Light') : t('Dark')}
          </Button>
        </div>

        <main className="mx-auto my-auto w-full max-w-md p-4">{content}</main>

        {!inPractice() && <footer className="flex flex-wrap items-center gap-2 border-t px-4 py-2 text-xs text-muted-foreground">
          <span className={cn('h-2 w-2 rounded-full', lost ? 'bg-destructive' : 'bg-emerald-500')} />
          {mode === 'client'
            ? <>{lost ? t('Not connected') : t('Connected to the main computer')} <bdi className="font-mono">{address}</bdi></>
            : mode === 'server' ? <>{t('This is the main computer')} <bdi className="font-mono">{lanIp}</bdi></> : t('This computer works alone')}
          <span className="flex-1" />
          {api.practice.isOffered() && (
            <Button type="button" variant="ghost" size="sm" onClick={() => void practise()}>
              <GraduationCap className="me-1.5 h-4 w-4" />{t('Practise with invented data')}
            </Button>
          )}
          <Button type="button" variant="ghost" size="sm" onClick={() => setDeviceSetup(true)}>
            <Settings className="me-1.5 h-3.5 w-3.5" />{t('Device Setup')}
          </Button>
        </footer>}
      </div>

      {deviceSetup && (
        <Dialog open onOpenChange={setDeviceSetup}>
          <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-lg">
            <DialogHeader>
              <DialogTitle>{t('Device Setup')}</DialogTitle>
              <DialogDescription>{t('Configure how this device connects to the PharmaSys database')}</DialogDescription>
            </DialogHeader>
            <DeviceSetupForm inDialog onSaved={() => setDeviceSetup(false)} />
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}

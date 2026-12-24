import { useState, useRef, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { useAuthStore } from '@/stores/auth.store';
import { api } from '@/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Settings, Monitor, Server, WifiOff, Eye, EyeOff } from 'lucide-react';
import { DeviceSetupForm } from '@/components/setup/DeviceSetupForm';
import { useConnectionStatus } from '@/hooks/useConnectionStatus';

// ─── Forgot-password flow steps ──────────────────────────────────────────────

type ForgotStep = 1 | 2 | 3;

interface ForgotState {
  step: ForgotStep;
  username: string;
  securityQuestion: string;
  answer: string;
  newPassword: string;
  confirmPassword: string;
  error: string;
  loading: boolean;
}

const initialForgotState: ForgotState = {
  step: 1,
  username: '',
  securityQuestion: '',
  answer: '',
  newPassword: '',
  confirmPassword: '',
  error: '',
  loading: false,
};

// ─── Password change modal state ─────────────────────────────────────────────

interface PasswordChangeState {
  currentPassword: string;
  newPassword: string;
  confirmPassword: string;
  error: string;
  loading: boolean;
}

const initialPasswordChangeState: PasswordChangeState = {
  currentPassword: '',
  newPassword: '',
  confirmPassword: '',
  error: '',
  loading: false,
};

// ─── Security question setup (first launch) ────────────────────────────────

const SECURITY_QUESTIONS = [
  "What is your mother's maiden name?",
  'What was the name of your first pet?',
  'What city were you born in?',
  'What is your favorite book?',
  'What was your childhood nickname?',
];

// ─── Component ───────────────────────────────────────────────────────────────

export function LoginPage() {
  const { t } = useTranslation();
  const login = useAuthStore((s) => s.login);
  const completeLogin = useAuthStore((s) => s.completeLogin);
  const isFirstLaunch = useAuthStore((s) => s.isFirstLaunch);
  const loadAppInfo = useAuthStore((s) => s.loadAppInfo);

  // Not only when the app starts: the first administrator may just have left
  useEffect(() => { void loadAppInfo(); }, [loadAppInfo]);

  // Login form state
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  // Forgot password flow
  const [showForgot, setShowForgot] = useState(false);
  const [forgot, setForgot] = useState<ForgotState>(initialForgotState);

  // Security question setup (shown after password change on first launch)
  const [showSecuritySetup, setShowSecuritySetup] = useState(false);
  const [secQuestion, setSecQuestion] = useState(SECURITY_QUESTIONS[0]);
  const [secAnswer, setSecAnswer] = useState('');
  const [secError, setSecError] = useState('');
  const [secLoading, setSecLoading] = useState(false);

  // Password change modal (shown after login when must_change_password === 1)
  const [showPasswordChange, setShowPasswordChange] = useState(false);
  const [pwChange, setPwChange] = useState<PasswordChangeState>(initialPasswordChangeState);

  const [showDeviceSetup, setShowDeviceSetup] = useState(false);

  // Connection status for server/client mode indicator
  const conn = useConnectionStatus();

  // Refs for autofocus management
  const usernameRef = useRef<HTMLInputElement>(null);
  const forgotUsernameRef = useRef<HTMLInputElement>(null);
  const forgotAnswerRef = useRef<HTMLInputElement>(null);
  const forgotNewPasswordRef = useRef<HTMLInputElement>(null);

  // Defensive cleanup — a prior Radix portal (e.g. the header DropdownMenu that
  // triggered logout) can leave `pointer-events: none` on <body> if it unmounts
  // mid-close, freezing the login inputs. Reset on mount.
  useEffect(() => {
    document.body.style.pointerEvents = '';
    document.body.style.removeProperty('pointer-events');
    document.body.removeAttribute('data-scroll-locked');
  }, []);

  // Focus management when switching views / steps
  // Use window.focus() + delayed input focus to reclaim Electron focus after logout navigation
  useEffect(() => {
    if (!showForgot) {
      window.focus();
      const timer = setTimeout(() => {
        // Not if the user was quicker: the password they are typing would
        // end up in the username field, for everyone to read.
        if (!(document.activeElement instanceof HTMLInputElement)) usernameRef.current?.focus();
      }, 150);
      return () => clearTimeout(timer);
    }
  }, [showForgot]);

  useEffect(() => {
    if (showForgot) {
      if (forgot.step === 1) forgotUsernameRef.current?.focus();
      else if (forgot.step === 2) forgotAnswerRef.current?.focus();
      else if (forgot.step === 3) forgotNewPasswordRef.current?.focus();
    }
  }, [showForgot, forgot.step]);

  // ── Login handler ────────────────────────────────────────────────────────

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!username.trim() || !password) {
      setError(t('Please enter username and password'));
      return;
    }
    setError('');
    setLoading(true);
    try {
      const user = await login(username.trim(), password);
      if (user.must_change_password === 1 || (isFirstLaunch && user.role === 'admin')) {
        setShowPasswordChange(true);
        setPwChange({ ...initialPasswordChangeState });
      }
    } catch (err: any) {
      setError(err.message || t('Login failed'));
    } finally {
      setLoading(false);
    }
  };

  // ── Forgot password handlers ─────────────────────────────────────────────

  const updateForgot = (patch: Partial<ForgotState>) => {
    setForgot((prev) => ({ ...prev, ...patch }));
  };

  const handleForgotStep1 = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!forgot.username.trim()) {
      updateForgot({ error: t('Please enter your username') });
      return;
    }
    updateForgot({ error: '', loading: true });
    try {
      const result = await api.auth.getSecurityQuestion(forgot.username.trim());
      if (!result || !result.question) {
        updateForgot({ error: t('No security question set for this account'), loading: false });
        return;
      }
      updateForgot({
        securityQuestion: result.question,
        step: 2,
        loading: false,
      });
    } catch (err: any) {
      updateForgot({ error: err.message || t('Failed to retrieve security question'), loading: false });
    }
  };

  const handleForgotStep2 = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!forgot.answer.trim()) {
      updateForgot({ error: t('Please enter your answer') });
      return;
    }
    updateForgot({ error: '', step: 3 });
  };

  const handleForgotStep3 = async (e: React.FormEvent) => {
    e.preventDefault();
    const { answer, newPassword, confirmPassword, username: forgotUsername } = forgot;

    if (!newPassword) {
      updateForgot({ error: t('Please enter a new password') });
      return;
    }
    if (newPassword.length < 8) {
      updateForgot({ error: t('Password must be at least 8 characters') });
      return;
    }
    if (newPassword !== confirmPassword) {
      updateForgot({ error: t('Passwords do not match') });
      return;
    }

    updateForgot({ error: '', loading: true });
    try {
      const result = await api.auth.resetPasswordWithSecurityAnswer(
        forgotUsername.trim(),
        answer.trim(),
        newPassword
      );
      if (result && result.error) {
        updateForgot({ error: result.error, loading: false });
        return;
      }
      if (result && result.success) {
        toast.success(t('Password reset successfully'));
        exitForgotFlow();
      } else {
        updateForgot({ error: t('Password reset failed'), loading: false });
      }
    } catch (err: any) {
      updateForgot({ error: err.message || t('Password reset failed'), loading: false });
    }
  };

  const forgotGoBack = () => {
    if (forgot.step === 1) {
      exitForgotFlow();
    } else {
      updateForgot({ step: (forgot.step - 1) as ForgotStep, error: '' });
    }
  };

  const exitForgotFlow = () => {
    setShowForgot(false);
    setForgot(initialForgotState);
  };

  const enterForgotFlow = () => {
    setShowForgot(true);
    setForgot({ ...initialForgotState, username: username.trim() });
    setError('');
  };

  // ── Password change modal handlers ───────────────────────────────────────

  const updatePwChange = (patch: Partial<PasswordChangeState>) => {
    setPwChange((prev) => ({ ...prev, ...patch }));
  };

  const handlePasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    const { currentPassword, newPassword, confirmPassword } = pwChange;

    if (!currentPassword || !newPassword || !confirmPassword) {
      updatePwChange({ error: t('All fields are required') });
      return;
    }
    if (newPassword.length < 8) {
      updatePwChange({ error: t('Password must be at least 8 characters') });
      return;
    }
    if (newPassword !== confirmPassword) {
      updatePwChange({ error: t('Passwords do not match') });
      return;
    }

    updatePwChange({ error: '', loading: true });
    try {
      const result = await api.auth.changePassword(currentPassword, newPassword);
      if (result && result.error) {
        updatePwChange({ error: result.error, loading: false });
        return;
      }
      if (result && result.success) {
        toast.success(t('Password changed successfully'));
        setShowPasswordChange(false);
        setPwChange(initialPasswordChangeState);
        // On first launch, also require security question setup
        if (isFirstLaunch) {
          setShowSecuritySetup(true);
        } else {
          // Password changed — now fully authenticate
          completeLogin();
        }
      } else {
        updatePwChange({ error: t('Password change failed'), loading: false });
      }
    } catch (err: any) {
      updatePwChange({ error: err.message || t('Password change failed'), loading: false });
    }
  };

  // ── Security question setup handler ─────────────────────────────────────
  const handleSecuritySetup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!secAnswer.trim()) {
      setSecError(t('Security answer is required'));
      return;
    }
    setSecError('');
    setSecLoading(true);
    try {
      const result = await api.auth.setSecurityQuestion(secQuestion, secAnswer.trim());
      if (result?.success) {
        toast.success(t('Security question set successfully'));
        setShowSecuritySetup(false);
        setSecAnswer('');
        // Security question set — now fully authenticate
        completeLogin();
      } else {
        setSecError(result?.error || t('Failed to set security question'));
      }
    } catch (err: any) {
      setSecError(err.message || t('Failed to set security question'));
    } finally {
      setSecLoading(false);
    }
  };

  // ── Render: Forgot password flow ─────────────────────────────────────────

  const renderForgotFlow = () => (
    <Card className="w-full max-w-md">
      <CardHeader className="text-center">
        <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-emerald-500/10">
          <span className="text-3xl font-bold text-emerald-500">P</span>
        </div>
        <CardTitle className="text-2xl">{t('Reset Password')}</CardTitle>
        <p className="text-sm text-muted-foreground">
          {forgot.step === 1 && t('Enter your username to begin')}
          {forgot.step === 2 && t('Answer your security question')}
          {forgot.step === 3 && t('Choose a new password')}
        </p>
      </CardHeader>
      <CardContent>
        {/* Step indicators */}
        <div className="mb-6 flex items-center justify-center gap-2">
          {([1, 2, 3] as const).map((step) => (
            <div key={step} className="flex items-center gap-2">
              <div
                className={`flex h-8 w-8 items-center justify-center rounded-full text-xs font-medium ${
                  forgot.step === step
                    ? 'bg-emerald-500 text-white'
                    : forgot.step > step
                      ? 'bg-emerald-500/20 text-emerald-500'
                      : 'bg-muted text-muted-foreground'
                }`}
              >
                {forgot.step > step ? '\u2713' : step}
              </div>
              {step < 3 && (
                <div
                  className={`h-0.5 w-8 ${
                    forgot.step > step ? 'bg-emerald-500/40' : 'bg-muted'
                  }`}
                />
              )}
            </div>
          ))}
        </div>

        {/* Step 1: Username */}
        {forgot.step === 1 && (
          <form onSubmit={handleForgotStep1} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="forgot-username">{t('Username')}</Label>
              <Input
                ref={forgotUsernameRef}
                id="forgot-username"
                type="text"
                value={forgot.username}
                onChange={(e) => updateForgot({ username: e.target.value })}
                placeholder={t('Enter your username')}
                autoComplete="username"
                disabled={forgot.loading}
              />
            </div>

            {forgot.error && (
              <p className="text-sm text-destructive">{forgot.error}</p>
            )}

            <div className="flex gap-2">
              <Button
                type="button"
                variant="outline"
                className="flex-1"
                onClick={forgotGoBack}
                disabled={forgot.loading}
              >
                {t('Back')}
              </Button>
              <Button type="submit" className="flex-1" disabled={forgot.loading}>
                {forgot.loading ? t('Loading...') : t('Next')}
              </Button>
            </div>
          </form>
        )}

        {/* Step 2: Security question */}
        {forgot.step === 2 && (
          <form onSubmit={handleForgotStep2} className="space-y-4">
            <div className="rounded-md border border-border bg-muted/50 p-3">
              <p className="text-xs font-medium text-muted-foreground">{t('Security Question')}</p>
              <p className="mt-1 text-sm font-medium">{forgot.securityQuestion}</p>
            </div>

            <div className="space-y-2">
              <Label htmlFor="forgot-answer">{t('Your Answer')}</Label>
              <Input
                ref={forgotAnswerRef}
                id="forgot-answer"
                type="text"
                value={forgot.answer}
                onChange={(e) => updateForgot({ answer: e.target.value })}
                placeholder={t('Enter your answer')}
                disabled={forgot.loading}
              />
            </div>

            {forgot.error && (
              <p className="text-sm text-destructive">{forgot.error}</p>
            )}

            <div className="flex gap-2">
              <Button
                type="button"
                variant="outline"
                className="flex-1"
                onClick={forgotGoBack}
                disabled={forgot.loading}
              >
                {t('Back')}
              </Button>
              <Button type="submit" className="flex-1" disabled={forgot.loading}>
                {t('Next')}
              </Button>
            </div>
          </form>
        )}

        {/* Step 3: New password */}
        {forgot.step === 3 && (
          <form onSubmit={handleForgotStep3} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="forgot-new-password">{t('New Password')}</Label>
              <Input
                ref={forgotNewPasswordRef}
                id="forgot-new-password"
                type="password"
                value={forgot.newPassword}
                onChange={(e) => updateForgot({ newPassword: e.target.value })}
                placeholder={t('Enter new password')}
                autoComplete="new-password"
                disabled={forgot.loading}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="forgot-confirm-password">{t('Confirm Password')}</Label>
              <Input
                id="forgot-confirm-password"
                type="password"
                value={forgot.confirmPassword}
                onChange={(e) => updateForgot({ confirmPassword: e.target.value })}
                placeholder={t('Confirm new password')}
                autoComplete="new-password"
                disabled={forgot.loading}
              />
            </div>

            <p className="text-xs text-muted-foreground">
              {t('Password must be at least 8 characters')}
            </p>

            {forgot.error && (
              <p className="text-sm text-destructive">{forgot.error}</p>
            )}

            <div className="flex gap-2">
              <Button
                type="button"
                variant="outline"
                className="flex-1"
                onClick={forgotGoBack}
                disabled={forgot.loading}
              >
                {t('Back')}
              </Button>
              <Button type="submit" className="flex-1" disabled={forgot.loading}>
                {forgot.loading ? t('Resetting...') : t('Reset Password')}
              </Button>
            </div>
          </form>
        )}
      </CardContent>
    </Card>
  );

  // ── Render: Login form ───────────────────────────────────────────────────

  const renderLoginForm = () => (
    <Card className="w-full max-w-md">
      <CardHeader className="text-center">
        <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-emerald-500/10">
          <span className="text-3xl font-bold text-emerald-500">P</span>
        </div>
        <CardTitle className="text-2xl">PharmaSys</CardTitle>
        <p className="text-sm text-muted-foreground">
          {t('Pharmacy Management System')}
        </p>
      </CardHeader>
      <CardContent>
        <form onSubmit={handleLogin} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="login-username">{t('Username')}</Label>
            <Input
              ref={usernameRef}
              id="login-username"
              type="text"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder={t('Enter your username')}
              autoFocus
              autoComplete="username"
              disabled={loading}
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="login-password">{t('Password')}</Label>
            <div className="relative">
              <Input
                id="login-password"
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={t('Enter your password')}
                autoComplete="current-password"
                disabled={loading}
                className="pe-10"
              />
              <button
                type="button"
                onClick={() => setShowPassword((s) => !s)}
                disabled={loading}
                className="absolute end-0 top-0 flex h-full w-10 items-center justify-center text-muted-foreground hover:text-foreground disabled:opacity-50"
                aria-label={showPassword ? t('Hide password') : t('Show password')}
                title={showPassword ? t('Hide password') : t('Show password')}
                tabIndex={-1}
              >
                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          {error && (
            <p className="text-sm text-destructive">{error}</p>
          )}

          {isFirstLaunch && (
            <div className="rounded-md border border-border bg-muted/50 px-3 py-2">
              <p className="text-xs text-muted-foreground">
                {t('Default credentials')}: <span className="font-mono font-medium text-foreground">admin</span> / <span className="font-mono font-medium text-foreground">admin123</span>
              </p>
            </div>
          )}

          <Button type="submit" className="w-full" disabled={loading}>
            {loading ? t('Signing in...') : t('Sign In')}
          </Button>

          <div className="text-center">
            <button
              type="button"
              className="text-sm text-muted-foreground hover:text-foreground transition-colors"
              onClick={enterForgotFlow}
            >
              {t('Forgot Password?')}
            </button>
          </div>
        </form>
      </CardContent>
    </Card>
  );

  // ── Render: Password change dialog ───────────────────────────────────────

  const renderPasswordChangeDialog = () => (
    <Dialog
      open={showPasswordChange}
      onOpenChange={(open) => {
        // Prevent closing by clicking overlay — user must change password
        if (!open && pwChange.loading) return;
        // Allow closing only via successful change (controlled by handler)
        // But still allow escape / X button if not loading
        if (!open) setShowPasswordChange(false);
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('Change Password Required')}</DialogTitle>
          <p className="text-sm text-muted-foreground">
            {t('You must change your password before continuing')}
          </p>
        </DialogHeader>

        <form onSubmit={handlePasswordChange} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="change-current-password">{t('Current Password')}</Label>
            <Input
              id="change-current-password"
              type="password"
              value={pwChange.currentPassword}
              onChange={(e) => updatePwChange({ currentPassword: e.target.value })}
              placeholder={t('Enter current password')}
              autoComplete="current-password"
              disabled={pwChange.loading}
              autoFocus
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="change-new-password">{t('New Password')}</Label>
            <Input
              id="change-new-password"
              type="password"
              value={pwChange.newPassword}
              onChange={(e) => updatePwChange({ newPassword: e.target.value })}
              placeholder={t('Enter new password')}
              autoComplete="new-password"
              disabled={pwChange.loading}
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="change-confirm-password">{t('Confirm Password')}</Label>
            <Input
              id="change-confirm-password"
              type="password"
              value={pwChange.confirmPassword}
              onChange={(e) => updatePwChange({ confirmPassword: e.target.value })}
              placeholder={t('Confirm new password')}
              autoComplete="new-password"
              disabled={pwChange.loading}
            />
          </div>

          <p className="text-xs text-muted-foreground">
            {t('Password must be at least 8 characters')}
          </p>

          {pwChange.error && (
            <p className="text-sm text-destructive">{pwChange.error}</p>
          )}

          <DialogFooter>
            <Button type="submit" className="w-full" disabled={pwChange.loading}>
              {pwChange.loading ? t('Changing...') : t('Change Password')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );

  // ── Render: Security question setup dialog ───────────────────────────────

  const renderSecuritySetupDialog = () => (
    <Dialog
      open={showSecuritySetup}
      onOpenChange={(open) => {
        if (!open && secLoading) return;
      }}
    >
      <DialogContent className="sm:max-w-md" onPointerDownOutside={(e) => e.preventDefault()}>
        <DialogHeader>
          <DialogTitle>{t('Set Security Question')}</DialogTitle>
          <DialogDescription>
            {t('Set a security question to recover your account if you forget your password')}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSecuritySetup} className="space-y-4">
          <div className="space-y-2">
            <Label>{t('Question')}</Label>
            <Select value={secQuestion} onValueChange={setSecQuestion}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {SECURITY_QUESTIONS.map((q) => (
                  <SelectItem key={q} value={q}>
                    {t(q)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-2">
            <Label htmlFor="sec-answer">{t('Answer')}</Label>
            <Input
              id="sec-answer"
              value={secAnswer}
              onChange={(e) => setSecAnswer(e.target.value)}
              placeholder={t('Your answer')}
              disabled={secLoading}
              autoFocus
            />
          </div>

          {secError && (
            <p className="text-sm text-destructive">{secError}</p>
          )}

          <DialogFooter>
            <Button type="submit" className="w-full" disabled={secLoading || !secAnswer.trim()}>
              {secLoading ? t('Saving...') : t('Set Security Question')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );

  // ── Render: Device setup dialog ──────────────────────────────────────────

  const renderDeviceSetupDialog = () => (
    <Dialog open={showDeviceSetup} onOpenChange={setShowDeviceSetup}>
      <DialogContent className="sm:max-w-lg max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Settings className="h-5 w-5" />
            {t('Device Setup')}
          </DialogTitle>
          <DialogDescription>
            {t('Configure how this device connects to the PharmaSys database')}
          </DialogDescription>
        </DialogHeader>
        <DeviceSetupForm inDialog onSaved={() => setShowDeviceSetup(false)} />
      </DialogContent>
    </Dialog>
  );

  // ── Main render ──────────────────────────────────────────────────────────

  return (
    <div className="flex min-h-screen items-center justify-center bg-background p-4">
      {showForgot ? renderForgotFlow() : renderLoginForm()}
      {renderPasswordChangeDialog()}
      {renderSecuritySetupDialog()}
      {renderDeviceSetupDialog()}

      {/* Connection status + Device setup — bottom bar */}
      <div className="fixed bottom-0 inset-x-0 flex items-center justify-between border-t border-border bg-background/80 px-4 py-2 backdrop-blur">
        {/* Connection status */}
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          {conn.mode === 'server' && (
            <>
              <Server className="h-3.5 w-3.5" />
              <span className="font-medium">{t('Server')}</span>
              <span className="font-mono">{conn.lanIp || '...'}</span>
              <span className="relative flex h-2 w-2">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
              </span>
            </>
          )}
          {conn.mode === 'client' && conn.connected && (
            <>
              <Monitor className="h-3.5 w-3.5" />
              <span className="font-medium">{t('Client')}</span>
              <span className="text-emerald-600 dark:text-emerald-400">{t('Connected')}</span>
              <span className="font-mono">{conn.serverUrl.replace('http://', '')}</span>
              <span className="relative flex h-2 w-2">
                <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
              </span>
            </>
          )}
          {conn.mode === 'client' && !conn.connected && (
            <>
              <WifiOff className="h-3.5 w-3.5 text-destructive" />
              <span className="font-medium text-destructive">{t('Disconnected')}</span>
              <span className="font-mono">{conn.serverUrl.replace('http://', '')}</span>
              <span className="relative flex h-2 w-2">
                <span className="relative inline-flex h-2 w-2 rounded-full bg-destructive" />
              </span>
            </>
          )}
        </div>

        {/* Device setup button */}
        <button
          type="button"
          onClick={() => setShowDeviceSetup(true)}
          className="flex items-center gap-2 rounded-full border border-border bg-background/80 px-3 py-1.5 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          title={t('Device Setup')}
        >
          <Settings className="h-3.5 w-3.5" />
          {t('Device Setup')}
        </button>
      </div>
    </div>
  );
}

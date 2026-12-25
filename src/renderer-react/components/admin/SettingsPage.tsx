import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation } from 'react-router-dom';
import { toast } from 'sonner';
import {
  Building2,
  Monitor,
  ScrollText,
  Users,
  Receipt,
  SlidersHorizontal,
  Landmark,
  Database,
  ShieldCheck,
  Lock,
  Loader2,
  Save,
  Plus,
  Trash2,
  RefreshCw,
  Download,
  RotateCcw,
  AlertTriangle,
  Eye,
  EyeOff,
  Upload,
  CalendarClock,
  ArrowLeftRight,
} from 'lucide-react';
import { api } from '@/api';
import { inPractice } from '@/lib/practice';
import { followShop } from '@/lib/language';
import { formatAmount } from '@/lib/utils';
import { momentText } from '@/lib/when';
import { SECURITY_QUESTIONS } from '@/lib/security-questions';
import { useSettingsStore } from '@/stores/settings.store';
import { ReceiptPrinterCard } from '@/components/receipt-printer/ReceiptPrinterCard';
import { AuditPage } from './AuditPage';
import { DataPlaces } from './DataPlaces';
import { UsersPage } from './UsersPage';
import { DeviceSetupForm } from '@/components/setup/DeviceSetupForm';
import { useAuthStore } from '@/stores/auth.store';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Separator } from '@/components/ui/separator';
import { Switch } from '@/components/ui/switch';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { brokenLimits, numberSetting, type NumberSetting } from '../../../core/common/number-settings';
import { useTourContext } from '@/tours/TourProvider';
import { HelpCircle, Check, Play } from 'lucide-react';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface BankAccount {
  id: string;
  name: string;
  account_number: string;
  enabled: boolean;
}

const DEFAULT_BANKS: BankAccount[] = [
  { id: 'bok', name: 'BOK', account_number: '', enabled: true },
  { id: 'fawry', name: 'FAWRY', account_number: '', enabled: true },
  { id: 'ocash', name: 'OCASH', account_number: '', enabled: true },
];

interface BackupEntry {
  filename: string;
  size: number;
  created_at: string;
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Format byte size to human-readable KB/MB */
function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * The backend returns Setting[] ({key, value, updated_at}[]), but the page
 * needs Record<string, string>. This normalises both shapes.
 */
function toRecord(data: unknown): Record<string, string> {
  if (Array.isArray(data)) {
    const record: Record<string, string> = {};
    for (const item of data) {
      if (item && typeof item === 'object' && 'key' in item) {
        record[(item as { key: string }).key] = String((item as { value: unknown }).value ?? '');
      }
    }
    return record;
  }
  return (data as Record<string, string>) || {};
}

/** Parse bank_config JSON safely, falling back to defaults */
function parseBankAccounts(json: string | undefined): BankAccount[] {
  if (!json) return DEFAULT_BANKS;
  try {
    const parsed = JSON.parse(json);
    return Array.isArray(parsed) && parsed.length > 0 ? parsed : DEFAULT_BANKS;
  } catch {
    return DEFAULT_BANKS;
  }
}

// ---------------------------------------------------------------------------
// Loading skeleton
// ---------------------------------------------------------------------------

function SettingsSkeleton() {
  return (
    <div className="flex h-full flex-col p-4 space-y-4">
      <Skeleton className="h-8 w-48" />
      <Skeleton className="h-10 w-96" />
      <div className="space-y-4 mt-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <Skeleton key={i} className="h-24 w-full" />
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// SettingsPage
// ---------------------------------------------------------------------------

export function SettingsPage() {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const location = useLocation();
  const loadSettings = useSettingsStore((s) => s.loadSettings);
  const currentUser = useAuthStore((s) => s.currentUser);
  const { getAvailableTours, startTour, isCompleted, resetAllTours } = useTourContext();

  // ── Master loading state ──────────────────────────────────────────────────
  const [initialLoading, setInitialLoading] = useState(true);
  const [settings, setSettings] = useState<Record<string, string>>({});

  // ── Business Information ──────────────────────────────────────────────────
  const [businessName, setBusinessName] = useState('');
  const [businessAddress, setBusinessAddress] = useState('');
  const [businessPhone, setBusinessPhone] = useState('');
  const [savingBusiness, setSavingBusiness] = useState(false);

  // ── Receipt Settings ──────────────────────────────────────────────────────
  const [receiptHeader, setReceiptHeader] = useState('');
  const [receiptFooter, setReceiptFooter] = useState('');
  const [savingReceipt, setSavingReceipt] = useState(false);

  // ── System Preferences ────────────────────────────────────────────────────
  const [language, setLanguage] = useState('en');
  const [expiryWarningDays, setExpiryWarningDays] = useState('90');
  const [defaultMarkup, setDefaultMarkup] = useState('20');
  const [shiftsEnabled, setShiftsEnabled] = useState(true);
  const [returnWindowShifts, setReturnWindowShifts] = useState('2');
  const [returnWindowDays, setReturnWindowDays] = useState('7');
  const [voidWindowHours, setVoidWindowHours] = useState('24');
  const [savingPreferences, setSavingPreferences] = useState(false);

  // ── Security Settings (admin-only) ──────────────────────────────────────
  const [sessionTimeout, setSessionTimeout] = useState('0');
  const [loginNames, setLoginNames] = useState(true);
  const [lockoutAttempts, setLockoutAttempts] = useState('5');
  const [lockoutDuration, setLockoutDuration] = useState('15');
  const [savingSecurity, setSavingSecurity] = useState(false);

  // ── Bank Accounts ─────────────────────────────────────────────────────────
  const [bankAccounts, setBankAccounts] = useState<BankAccount[]>([]);
  const [savingBanks, setSavingBanks] = useState(false);

  // ── Backups ───────────────────────────────────────────────────────────────
  const [backups, setBackups] = useState<BackupEntry[]>([]);
  const [loadingBackups, setLoadingBackups] = useState(false);
  const [creatingBackup, setCreatingBackup] = useState(false);
  const [restoringBackup, setRestoringBackup] = useState<string | null>(null);
  const [restoringFromFile, setRestoringFromFile] = useState(false);
  const [backupInterval, setBackupInterval] = useState('2');
  // Backups are files on the server: a LAN client can't pick or copy one.
  const [isLanClient, setIsLanClient] = useState(false);
  const [savingBackupInterval, setSavingBackupInterval] = useState(false);

  // ── Recurring Expense Generation ─────────────────────────────────────────
  const [generationMode, setGenerationMode] = useState('startup');
  const [generationHour, setGenerationHour] = useState('0');
  const [savingGeneration, setSavingGeneration] = useState(false);

  // ── Cash Exchange Validation Settings ─────────────────────────────────────
  const [cashExchangeEnabled, setCashExchangeEnabled] = useState(true);
  const [cashExchangeMode, setCashExchangeMode] = useState<'warning' | 'strict'>('warning');
  const [cashExchangeMinThreshold, setCashExchangeMinThreshold] = useState('0');
  const [cashExchangeAllowAdminOverride, setCashExchangeAllowAdminOverride] = useState(true);
  const [cashExchangeUseRealtime, setCashExchangeUseRealtime] = useState(true);
  const [cashCalculationMode, setCashCalculationMode] = useState<'shift_only' | 'shift_with_reserve'>('shift_only');
  const [cashReserveAmount, setCashReserveAmount] = useState('0');
  const [savingCashExchange, setSavingCashExchange] = useState(false);

  // ── Account Security — Change Password ────────────────────────────────────
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [changingPassword, setChangingPassword] = useState(false);
  const [showCurrentPassword, setShowCurrentPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);

  // ── Account Security — Security Question ──────────────────────────────────
  const [securityQuestion, setSecurityQuestion] = useState(SECURITY_QUESTIONS[0]);
  const [securityAnswer, setSecurityAnswer] = useState('');
  const [savingSecurityQ, setSavingSecurityQ] = useState(false);

  // ── Initial data load ─────────────────────────────────────────────────────
  const fetchSettings = useCallback(async () => {
    try {
      const raw = await api.settings.getAll();
      const s = toRecord(raw);
      setSettings(s);
      const number = (key: NumberSetting) => String(numberSetting(key, s[key]));

      setBusinessName(s['business_name'] || '');
      setBusinessAddress(s['business_address'] || '');
      setBusinessPhone(s['business_phone'] || '');
      setReceiptHeader(s['receipt_header'] || '');
      setReceiptFooter(s['receipt_footer'] || '');
      setLanguage(s['language'] || 'en');
      setExpiryWarningDays(number('expiry_warning_days'));
      setDefaultMarkup(number('default_markup_percent'));
      setShiftsEnabled(s['shifts_enabled'] !== 'false');
      setReturnWindowShifts(number('return_window_shifts'));
      setReturnWindowDays(number('return_window_days'));
      setVoidWindowHours(number('void_window_hours'));
      setSessionTimeout(number('session_timeout_minutes'));
      setLoginNames(s['login_show_names'] !== 'false');
      setLockoutAttempts(number('account_lockout_attempts'));
      setLockoutDuration(number('account_lockout_duration_minutes'));
      setBankAccounts(parseBankAccounts(s['bank_config']));
      setBackupInterval(number('auto_backup_hours'));
      setGenerationMode(s['recurring_generation_mode'] || 'startup');
      setGenerationHour(number('recurring_generation_hour'));
      setCashExchangeEnabled(s['cash_exchange_validation_enabled'] !== 'false');
      setCashExchangeMode((s['cash_exchange_validation_mode'] as 'warning' | 'strict') || 'warning');
      setCashExchangeMinThreshold(number('cash_exchange_min_threshold'));
      setCashExchangeAllowAdminOverride(s['cash_exchange_allow_admin_override'] !== 'false');
      setCashExchangeUseRealtime(s['cash_exchange_use_realtime'] !== 'false');
      setCashCalculationMode((s['cash_calculation_mode'] as 'shift_only' | 'shift_with_reserve') || 'shift_only');
      setCashReserveAmount(number('cash_reserve_amount'));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('Failed to load settings'));
    }
  }, [t]);

  const fetchBackups = useCallback(async () => {
    setLoadingBackups(true);
    try {
      const data = await api.backup.list();
      setBackups(Array.isArray(data) ? data : []);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('Failed to load backups'));
    } finally {
      setLoadingBackups(false);
    }
  }, [t]);

  useEffect(() => {
    let cancelled = false;

    api.device.getConfig()
      .then((device) => { if (!cancelled) setIsLanClient(device.mode === 'client'); })
      .catch(() => { /* not known: offer everything, the server refuses what it can't do */ });

    (async () => {
      await fetchSettings();
      if (!cancelled && !inPractice()) {
        await fetchBackups();
      }
      if (!cancelled) {
        setInitialLoading(false);
      }
    })();

    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Says what is wrong with the first number that can't be saved, if any. */
  function hasBadNumber(fields: Array<[NumberSetting, label: string, value: string]>): boolean {
    for (const [key, label, value] of fields) {
      const limits = brokenLimits(key, value);
      if (!limits) continue;
      toast.error(t('{{field}}: enter a whole number from {{min}} to {{max}}', {
        field: t(label), min: formatAmount(limits.min), max: formatAmount(limits.max),
      }));
      return true;
    }
    return false;
  }

  // ── Generic multi-key save helper ─────────────────────────────────────────
  async function saveKeys(
    keys: Record<string, string>,
    setLoading: (v: boolean) => void,
    successMsg: string
  ) {
    setLoading(true);
    try {
      for (const [key, value] of Object.entries(keys)) {
        if (settings[key] !== value) {
          await api.settings.set(key, value);
        }
      }
      await loadSettings();
      setSettings((prev) => ({ ...prev, ...keys }));
      toast.success(t(successMsg));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('Failed to save settings'));
    } finally {
      setLoading(false);
    }
  }

  // ── Save handlers ─────────────────────────────────────────────────────────
  async function handleSaveBusiness() {
    await saveKeys(
      {
        business_name: businessName.trim(),
        business_address: businessAddress.trim(),
        business_phone: businessPhone.trim(),
      },
      setSavingBusiness,
      'Business information saved'
    );
  }

  async function handleSaveReceipt() {
    await saveKeys(
      {
        receipt_header: receiptHeader.trim(),
        receipt_footer: receiptFooter.trim(),
      },
      setSavingReceipt,
      'Receipt settings saved'
    );
  }

  async function handleSavePreferences() {
    if (hasBadNumber([
      ['default_markup_percent', 'Default Markup %', defaultMarkup],
      ['return_window_shifts', 'Return Window (Shifts)', returnWindowShifts],
      ['return_window_days', 'Return Window (Days)', returnWindowDays],
      ['void_window_hours', 'Void Window (Hours)', voidWindowHours],
      ['expiry_warning_days', 'Expiry Warning Days', expiryWarningDays],
    ])) return;

    setSavingPreferences(true);
    try {
      const keys: Record<string, string> = {
        language,
        expiry_warning_days: expiryWarningDays,
        default_markup_percent: defaultMarkup,
        shifts_enabled: String(shiftsEnabled),
        return_window_shifts: returnWindowShifts,
        return_window_days: returnWindowDays,
        void_window_hours: voidWindowHours,
      };

      for (const [key, value] of Object.entries(keys)) {
        if (settings[key] !== value) {
          await api.settings.set(key, value);
        }
      }

      if (language !== (settings['language'] || 'en')) followShop(language);
      await loadSettings();
      setSettings((prev) => ({ ...prev, ...keys }));
      toast.success(t('System preferences saved'));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('Failed to save settings'));
    } finally {
      setSavingPreferences(false);
    }
  }

  async function handleSaveBanks() {
    const cleaned = bankAccounts.filter((acc) => acc.name.trim());
    setSavingBanks(true);
    try {
      await api.settings.set('bank_config', JSON.stringify(cleaned));
      await loadSettings();
      setSettings((prev) => ({
        ...prev,
        bank_config: JSON.stringify(cleaned),
      }));
      setBankAccounts(cleaned.length > 0 ? cleaned : DEFAULT_BANKS);
      toast.success(t('Bank accounts saved'));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('Failed to save bank accounts'));
    } finally {
      setSavingBanks(false);
    }
  }

  function handleAddBankAccount() {
    const id = `bank_${Date.now()}`;
    setBankAccounts((prev) => [...prev, { id, name: '', account_number: '', enabled: true }]);
  }

  function handleRemoveBankAccount(index: number) {
    setBankAccounts((prev) => prev.filter((_, i) => i !== index));
  }

  function handleBankAccountChange(
    index: number,
    field: keyof BankAccount,
    value: string
  ) {
    setBankAccounts((prev) =>
      prev.map((acc, i) => {
        if (i !== index) return acc;
        if (field === 'enabled') return { ...acc, enabled: value === 'true' };
        return { ...acc, [field]: value };
      })
    );
  }

  async function handleSaveSecuritySettings() {
    if (hasBadNumber([
      ['session_timeout_minutes', 'Session Timeout (minutes)', sessionTimeout],
      ['account_lockout_attempts', 'Lockout Attempts', lockoutAttempts],
      ['account_lockout_duration_minutes', 'Lockout Duration (minutes)', lockoutDuration],
    ])) return;
    await saveKeys(
      {
        session_timeout_minutes: sessionTimeout,
        account_lockout_attempts: lockoutAttempts,
        account_lockout_duration_minutes: lockoutDuration,
        login_show_names: String(loginNames),
      },
      setSavingSecurity,
      'Security settings saved'
    );
  }

  async function handleCreateBackup() {
    setCreatingBackup(true);
    try {
      const result = await api.backup.create();
      if (result?.success) {
        toast.success(`${t('Backup created')}: ${result.filename}`);
        await fetchBackups();
        if (isLanClient) return;
        // Prompt user to save to a custom location
        try {
          const saveResult = await api.backup.saveAs(result.path);
          if (saveResult?.success) {
            toast.success(t('Backup saved successfully'));
          }
        } catch { /* user cancelled dialog — ignore */ }
      } else {
        toast.error(t('Failed to create backup'));
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('Failed to create backup'));
    } finally {
      setCreatingBackup(false);
    }
  }

  async function handleRestoreBackup(filename: string) {
    const confirmed = await confirm({
      description: t('Are you sure you want to restore this backup? All current data will be overwritten. This action cannot be undone.'),
      destructive: true,
    });
    if (!confirmed) return;

    setRestoringBackup(filename);
    try {
      const result = await api.backup.restore(filename);
      if (result?.success) {
        toast.success(t('Backup restored successfully. Restarting application...'));
        setTimeout(() => api.app.restart(), 1500);
      } else {
        toast.error(t('Failed to restore backup'));
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('Failed to restore backup'));
    } finally {
      setRestoringBackup(null);
    }
  }

  async function handleRestoreFromFile() {
    const confirmed = await confirm({
      description: t('Are you sure you want to restore a backup from file? All current data will be overwritten. This action cannot be undone.'),
      destructive: true,
    });
    if (!confirmed) return;

    setRestoringFromFile(true);
    try {
      const result = await api.backup.restoreFromFile();
      if (result?.success) {
        toast.success(t('Backup restored successfully. Restarting application...'));
        setTimeout(() => api.app.restart(), 1500);
      } else if (result?.error) {
        toast.error(result.error);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('Failed to restore backup'));
    } finally {
      setRestoringFromFile(false);
    }
  }

  async function handleSaveBackupInterval() {
    if (hasBadNumber([['auto_backup_hours', 'Auto Backup Interval (hours)', backupInterval]])) return;
    setSavingBackupInterval(true);
    try {
      await api.settings.set('auto_backup_hours', backupInterval);
      toast.success(t('Backup interval saved'));
      await loadSettings();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('Failed to save backup interval'));
    } finally {
      setSavingBackupInterval(false);
    }
  }

  async function handleSaveGeneration() {
    setSavingGeneration(true);
    try {
      await api.settings.set('recurring_generation_mode', generationMode);
      await api.settings.set('recurring_generation_hour', generationHour);
      toast.success(t('Generation settings saved'));
      await loadSettings();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('Failed to save settings'));
    } finally {
      setSavingGeneration(false);
    }
  }

  async function handleSaveCashExchangeValidation() {
    if (hasBadNumber([
      ['cash_exchange_min_threshold', 'Minimum cash threshold (SDG)', cashExchangeMinThreshold],
      ['cash_reserve_amount', 'Cash reserve amount (SDG)', cashReserveAmount],
    ])) return;
    setSavingCashExchange(true);
    try {
      await api.settings.set('cash_exchange_validation_enabled', cashExchangeEnabled ? 'true' : 'false');
      await api.settings.set('cash_exchange_validation_mode', cashExchangeMode);
      await api.settings.set('cash_exchange_min_threshold', cashExchangeMinThreshold);
      await api.settings.set('cash_exchange_allow_admin_override', cashExchangeAllowAdminOverride ? 'true' : 'false');
      await api.settings.set('cash_exchange_use_realtime', cashExchangeUseRealtime ? 'true' : 'false');
      await api.settings.set('cash_calculation_mode', cashCalculationMode);
      await api.settings.set('cash_reserve_amount', cashReserveAmount);
      toast.success(t('Cash exchange validation settings saved'));
      await loadSettings();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('Failed to save settings'));
    } finally {
      setSavingCashExchange(false);
    }
  }

  async function handleChangePassword(e: React.FormEvent) {
    e.preventDefault();

    if (!currentPassword) {
      toast.error(t('Current password is required'));
      return;
    }
    if (newPassword.length < 8) {
      toast.error(t('Password must be at least 8 characters'));
      return;
    }
    if (newPassword !== confirmPassword) {
      toast.error(t('Passwords do not match'));
      return;
    }

    setChangingPassword(true);
    try {
      const result = await api.auth.changePassword(currentPassword, newPassword);
      if (result?.success) {
        toast.success(t('Password changed successfully'));
        setCurrentPassword('');
        setNewPassword('');
        setConfirmPassword('');
        setShowCurrentPassword(false);
        setShowNewPassword(false);
      } else {
        toast.error(result?.error || t('Failed to change password'));
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('Failed to change password'));
    } finally {
      setChangingPassword(false);
    }
  }

  async function handleSetSecurityQuestion(e: React.FormEvent) {
    e.preventDefault();

    if (!securityAnswer.trim()) {
      toast.error(t('Security answer is required'));
      return;
    }

    setSavingSecurityQ(true);
    try {
      const result = await api.auth.setSecurityQuestion(
        securityQuestion,
        securityAnswer.trim()
      );
      if (result?.success) {
        toast.success(t('Security question set successfully'));
        setSecurityAnswer('');
      } else {
        toast.error(result?.error || t('Failed to set security question'));
      }
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : t('Failed to set security question')
      );
    } finally {
      setSavingSecurityQ(false);
    }
  }

  const isAdmin = currentUser?.role === 'admin';
  const practice = inPractice(); // has no other computers, no copies and no passwords
  const askedTab = (location.state as { tab?: string } | null)?.tab;
  const [tab, setTab] = useState(askedTab ?? 'general');
  useEffect(() => { if (askedTab) setTab(askedTab); }, [askedTab, location.key]);

  if (initialLoading) {
    return <SettingsSkeleton />;
  }

  // ── Save button helper ────────────────────────────────────────────────────
  const SaveBtn = ({ saving, onClick, label }: { saving: boolean; onClick: () => void; label?: string }) => (
    <Button onClick={onClick} disabled={saving} className="gap-1.5">
      {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
      {t(label || 'Save')}
    </Button>
  );

  return (
    <div className="flex h-full flex-col">
      <Tabs value={tab} onValueChange={setTab} className="flex h-full flex-col">
        <div className="flex items-center justify-between px-4 pt-3 pb-1">
          <h1 className="text-2xl font-bold tracking-tight">{t('Settings')}</h1>
        </div>

        <TabsList className="mx-4 w-fit">
          {isAdmin && (
            <TabsTrigger value="general" className="gap-1.5">
              <SlidersHorizontal className="h-4 w-4" />
              {t('General')}
            </TabsTrigger>
          )}
          <TabsTrigger value="users" className="gap-1.5">
            <Users className="h-4 w-4" />
            {t('Users')}
          </TabsTrigger>
          {isAdmin && (
            <TabsTrigger value="banks" className="gap-1.5">
              <Landmark className="h-4 w-4" />
              {t('Bank Accounts')}
            </TabsTrigger>
          )}
          {isAdmin && (
            <TabsTrigger value="cash-exchange" className="gap-1.5">
              <ArrowLeftRight className="h-4 w-4" />
              {t('Cash Exchange Validation')}
            </TabsTrigger>
          )}
          {isAdmin && !practice && (
            <TabsTrigger value="backup" className="gap-1.5">
              <Database className="h-4 w-4" />
              {t('Backup')}
            </TabsTrigger>
          )}
          {!practice && <TabsTrigger value="computers" className="gap-1.5">
            <Monitor className="h-4 w-4" />
            {t('Computers')}
          </TabsTrigger>}
          {!practice && <TabsTrigger value="security" className="gap-1.5">
            <ShieldCheck className="h-4 w-4" />
            {t('Security')}
          </TabsTrigger>}
          <TabsTrigger value="log" className="gap-1.5">
            <ScrollText className="h-4 w-4" />
            {t('Audit Log')}
          </TabsTrigger>
        </TabsList>

        <TabsContent value="users" className="flex-1 overflow-y-auto p-4"><UsersPage /></TabsContent>
        <TabsContent value="computers" className="flex-1 overflow-y-auto p-4">
          <div className="max-w-2xl space-y-4">
            <p className="text-muted-foreground">{t('Configure how this device connects to the PharmaSys database')}</p>
            <DeviceSetupForm />
          </div>
        </TabsContent>
        <TabsContent value="log" className="flex-1 overflow-hidden"><AuditPage /></TabsContent>

        {/* ================================================================ */}
        {/* General Tab                                                      */}
        {/* ================================================================ */}
        {isAdmin && (
          <TabsContent value="general" className="flex-1 overflow-hidden">
            <div className="h-full overflow-y-auto p-4 space-y-6">

              {/* ── Business Information ──────────────────────────────────── */}
              <section data-tour="settings-pharmacy" className="space-y-4">
                <div className="flex items-center gap-2">
                  <Building2 className="h-4 w-4 text-muted-foreground" />
                  <h2 className="text-sm font-semibold">{t('Business Information')}</h2>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="business-name">{t('Business Name')}</Label>
                    <Input
                      id="business-name"
                      value={businessName}
                      onChange={(e) => setBusinessName(e.target.value)}
                      placeholder={t('e.g. PharmaSys Pharmacy')}
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="business-phone">{t('Business Phone')}</Label>
                    <Input
                      id="business-phone"
                      value={businessPhone}
                      onChange={(e) => setBusinessPhone(e.target.value)}
                      placeholder={t('e.g. +249 123 456 789')}
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="business-address">{t('Business Address')}</Label>
                  <Textarea
                    id="business-address"
                    rows={2}
                    value={businessAddress}
                    onChange={(e) => setBusinessAddress(e.target.value)}
                    placeholder={t('Street address, city, state')}
                  />
                </div>

                <div className="flex justify-end">
                  <SaveBtn saving={savingBusiness} onClick={handleSaveBusiness} />
                </div>
              </section>

              <Separator />

              {/* ── Receipt Settings ──────────────────────────────────────── */}
              <section data-tour="settings-receipt" className="space-y-4">
                <div className="flex items-center gap-2">
                  <Receipt className="h-4 w-4 text-muted-foreground" />
                  <h2 className="text-sm font-semibold">{t('Receipt Settings')}</h2>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="receipt-header">{t('Receipt Header')}</Label>
                    <Textarea
                      id="receipt-header"
                      rows={3}
                      value={receiptHeader}
                      onChange={(e) => setReceiptHeader(e.target.value)}
                      placeholder={t('Text shown above items on the receipt')}
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="receipt-footer">{t('Receipt Footer')}</Label>
                    <Textarea
                      id="receipt-footer"
                      rows={3}
                      value={receiptFooter}
                      onChange={(e) => setReceiptFooter(e.target.value)}
                      placeholder={t('Text shown below totals on the receipt')}
                    />
                  </div>
                </div>

                <div className="flex justify-end">
                  <SaveBtn saving={savingReceipt} onClick={handleSaveReceipt} />
                </div>
              </section>

              <Separator />
              <ReceiptPrinterCard />
              <Separator />

              {/* ── System Preferences ────────────────────────────────────── */}
              <section className="space-y-4">
                <div className="flex items-center gap-2">
                  <SlidersHorizontal className="h-4 w-4 text-muted-foreground" />
                  <h2 className="text-sm font-semibold">{t('System Preferences')}</h2>
                </div>

                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  <div className="space-y-1.5">
                    <Label>{t('Language')}</Label>
                    <Select value={language} onValueChange={setLanguage}>
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="en">English</SelectItem>
                        <SelectItem value="ar">{t('Arabic')}</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="default-markup">{t('Default Markup %')}</Label>
                    <Input
                      id="default-markup"
                      type="number"
                      min={0}
                      step={1}
                      value={defaultMarkup}
                      onChange={(e) => setDefaultMarkup(e.target.value)}
                    />
                  </div>

                  <div className="flex items-center justify-between rounded-lg border p-3 sm:col-span-2 lg:col-span-3">
                    <div className="flex-1 me-4">
                      <Label htmlFor="shifts-toggle" className="text-sm font-medium cursor-pointer">
                        {t('Require Shifts')}
                      </Label>
                      <p className="text-xs text-muted-foreground mt-0.5">
                        {t('When disabled, sales and returns work without opening a shift. Useful for single-pharmacist pharmacies.')}
                      </p>
                    </div>
                    <Switch
                      id="shifts-toggle"
                      checked={shiftsEnabled}
                      onCheckedChange={setShiftsEnabled}
                    />
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:col-span-2 sm:grid-cols-3 lg:col-span-3">
                    <div className="space-y-1.5">
                      <Label htmlFor="return-window-shifts">{t('Return Window (Shifts)')}</Label>
                      <Input
                        id="return-window-shifts"
                        type="number"
                        min={1}
                        step={1}
                        value={returnWindowShifts}
                        onChange={(e) => setReturnWindowShifts(e.target.value)}
                      />
                      <p className="text-xs text-muted-foreground">
                        {t('Cashiers can return a sale from within this many of their own past shifts.')}
                      </p>
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="return-window-days">{t('Return Window (Days)')}</Label>
                      <Input
                        id="return-window-days"
                        type="number"
                        min={1}
                        step={1}
                        value={returnWindowDays}
                        onChange={(e) => setReturnWindowDays(e.target.value)}
                      />
                      <p className="text-xs text-muted-foreground">
                        {t('Whoever may return any sale (or everyone, when shifts are off) can do so up to this many days after it.')}
                      </p>
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="void-window-hours">{t('Void Window (Hours)')}</Label>
                      <Input
                        id="void-window-hours"
                        type="number"
                        min={1}
                        step={1}
                        value={voidWindowHours}
                        onChange={(e) => setVoidWindowHours(e.target.value)}
                      />
                      <p className="text-xs text-muted-foreground">
                        {t('How long after a sale/return it can be voided. Admins can still void an older transaction; it is flagged in the audit log.')}
                      </p>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="expiry-days">{t('Expiry Warning Days')}</Label>
                    <Input
                      id="expiry-days"
                      type="number"
                      min={0}
                      step={1}
                      value={expiryWarningDays}
                      onChange={(e) => setExpiryWarningDays(e.target.value)}
                    />
                    <p className="text-xs text-muted-foreground">{t('Goods that expire within so many days are marked, so that they are sold first.')}</p>
                  </div>
                </div>

                <div className="flex justify-end">
                  <SaveBtn saving={savingPreferences} onClick={handleSavePreferences} />
                </div>
              </section>

              {/* ── Recurring Expense Generation ─────────────────────────── */}
              <section className="space-y-3">
                <div className="flex items-center gap-2">
                  <CalendarClock className="h-4 w-4 text-muted-foreground" />
                  <h2 className="text-sm font-semibold">{t('Recurring Expense Generation')}</h2>
                </div>
                <div className="grid gap-3 sm:grid-cols-3">
                  <div className="space-y-1.5">
                    <Label>{t('Generation Mode')}</Label>
                    <Select value={generationMode} onValueChange={setGenerationMode}>
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="startup">{t('On Startup')}</SelectItem>
                        <SelectItem value="scheduled">{t('Scheduled (daily)')}</SelectItem>
                        <SelectItem value="manual">{t('Manual Only')}</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  {generationMode === 'scheduled' && (
                    <div className="space-y-1.5">
                      <Label htmlFor="gen-hour">{t('Generation Hour')}</Label>
                      <Input
                        id="gen-hour"
                        type="number"
                        min={0}
                        max={23}
                        step={1}
                        value={generationHour}
                        onChange={(e) => setGenerationHour(e.target.value)}
                      />
                      <p className="text-xs text-muted-foreground">
                        {t('0 = midnight, 12 = noon, 23 = 11 PM')}
                      </p>
                    </div>
                  )}
                </div>
                <div className="flex justify-end">
                  <SaveBtn saving={savingGeneration} onClick={handleSaveGeneration} />
                </div>
              </section>
            </div>
          </TabsContent>
        )}

        {/* ================================================================ */}
        {/* Bank Accounts Tab                                                */}
        {/* ================================================================ */}
        {isAdmin && (
          <TabsContent value="banks" className="flex-1 overflow-hidden">
            <div className="h-full overflow-y-auto p-4 space-y-4">
              <p className="text-sm text-muted-foreground">
                {t('Bank accounts available for bank transfer payments')}
              </p>

              {bankAccounts.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  {t('No bank accounts configured. Add one below.')}
                </p>
              ) : (
                <div className="space-y-3">
                  {bankAccounts.map((account, index) => (
                    <div key={account.id || index} className="flex items-center gap-3">
                      <div className="flex-1">
                        <Input
                          value={account.name}
                          onChange={(e) =>
                            handleBankAccountChange(index, 'name', e.target.value)
                          }
                          placeholder={t('Bank Name')}
                        />
                      </div>
                      <div className="flex-1">
                        <Input
                          value={account.account_number}
                          onChange={(e) =>
                            handleBankAccountChange(index, 'account_number', e.target.value)
                          }
                          placeholder={t('Account Number')}
                        />
                      </div>
                      <label className="flex items-center gap-1.5 text-xs text-muted-foreground whitespace-nowrap">
                        <input
                          type="checkbox"
                          checked={account.enabled}
                          onChange={(e) =>
                            handleBankAccountChange(index, 'enabled', e.target.checked ? 'true' : 'false')
                          }
                          className="h-4 w-4 rounded border-input"
                        />
                        {t('Enabled')}
                      </label>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-9 w-9 shrink-0 text-destructive hover:text-destructive"
                        onClick={() => handleRemoveBankAccount(index)}
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  ))}
                </div>
              )}

              <div className="flex items-center justify-between">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={handleAddBankAccount}
                  className="gap-1.5"
                >
                  <Plus className="h-3.5 w-3.5" />
                  {t('Add Bank Account')}
                </Button>

                <SaveBtn saving={savingBanks} onClick={handleSaveBanks} />
              </div>
            </div>
          </TabsContent>
        )}

        {/* ================================================================ */}
        {/* Backup Tab                                                       */}
        {/* ================================================================ */}
        {isAdmin && (
          <TabsContent value="backup" className="flex-1 overflow-hidden">
            <div className="h-full overflow-y-auto p-4 space-y-4">
              <DataPlaces />
              <h2 className="border-t pt-4 text-base font-semibold">{t('Backups on the main computer')}</h2>
              <div className="flex items-center gap-3">
                <Button
                  onClick={handleCreateBackup}
                  disabled={creatingBackup}
                  className="gap-1.5"
                >
                  {creatingBackup ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Download className="h-4 w-4" />
                  )}
                  {t('Create Backup')}
                </Button>

                {!isLanClient && (
                  <Button
                    variant="outline"
                    onClick={handleRestoreFromFile}
                    disabled={restoringFromFile}
                    className="gap-1.5"
                  >
                    {restoringFromFile ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Upload className="h-4 w-4" />
                    )}
                    {t('Restore from File')}
                  </Button>
                )}

                <Button
                  variant="outline"
                  size="sm"
                  onClick={fetchBackups}
                  disabled={loadingBackups}
                  className="gap-1.5"
                >
                  {loadingBackups ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="h-3.5 w-3.5" />
                  )}
                  {t('Refresh')}
                </Button>
              </div>

              {/* Auto-backup interval */}
              <div className="flex items-end gap-3">
                <div className="space-y-1.5">
                  <Label className="text-xs text-muted-foreground">{t('Auto Backup Interval (hours)')}</Label>
                  <Input
                    type="number"
                    min="0"
                    step="1"
                    value={backupInterval}
                    onChange={(e) => setBackupInterval(e.target.value)}
                    className="w-28"
                  />
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={handleSaveBackupInterval}
                  disabled={savingBackupInterval}
                  className="gap-1.5"
                >
                  {savingBackupInterval ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Save className="h-3.5 w-3.5" />
                  )}
                  {t('Save')}
                </Button>
                <p className="text-xs text-muted-foreground pb-1">
                  {t('Set to 0 to disable auto backup')}
                </p>
              </div>

              <Separator />

              {loadingBackups && backups.length === 0 ? (
                <div className="space-y-3">
                  {Array.from({ length: 3 }).map((_, i) => (
                    <Skeleton key={i} className="h-10 w-full" />
                  ))}
                </div>
              ) : backups.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-8 text-muted-foreground">
                  <Database className="mb-2 h-10 w-10" />
                  <p className="text-sm font-medium">{t('No backups found')}</p>
                  <p className="mt-1 text-xs">
                    {t('Create your first backup to protect your data')}
                  </p>
                </div>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t('Filename')}</TableHead>
                      <TableHead>{t('Size')}</TableHead>
                      <TableHead>{t('Created')}</TableHead>
                      <TableHead className="w-24">{t('Actions')}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {backups.map((backup) => (
                      <TableRow key={backup.filename}>
                        <TableCell className="font-mono text-sm">
                          {backup.filename}
                        </TableCell>
                        <TableCell className="text-muted-foreground">
                          {formatFileSize(backup.size)}
                        </TableCell>
                        <TableCell className="text-muted-foreground whitespace-nowrap">
                          {momentText(backup.created_at)}
                        </TableCell>
                        <TableCell>
                          <Button
                            variant="outline"
                            size="sm"
                            className="gap-1.5"
                            disabled={restoringBackup === backup.filename}
                            onClick={() => handleRestoreBackup(backup.filename)}
                          >
                            {restoringBackup === backup.filename ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <RotateCcw className="h-3.5 w-3.5" />
                            )}
                            {t('Restore')}
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </div>
          </TabsContent>
        )}

        {/* ================================================================ */}
        {/* Cash Exchange Validation Tab                                     */}
        {/* ================================================================ */}
        {isAdmin && (
          <TabsContent value="cash-exchange" className="flex-1 overflow-hidden">
            <div className="h-full overflow-y-auto p-4 space-y-6">
              <section className="space-y-4">
                <div className="flex items-center gap-2">
                  <ArrowLeftRight className="h-4 w-4 text-muted-foreground" />
                  <h2 className="text-sm font-semibold">{t('Cash Exchange Validation')}</h2>
                </div>
                <p className="text-xs text-muted-foreground">
                  {t('Configure cash exchange validation to prevent drawer shortages')}
                </p>

                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <div className="space-y-0.5">
                      <Label htmlFor="cash-exchange-enabled">{t('Enable cash exchange validation')}</Label>
                      <p className="text-xs text-muted-foreground">
                        {t('Validate drawer cash availability before allowing exchanges')}
                      </p>
                    </div>
                    <Switch
                      id="cash-exchange-enabled"
                      checked={cashExchangeEnabled}
                      onCheckedChange={setCashExchangeEnabled}
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="cash-exchange-mode">{t('Validation mode')}</Label>
                    <Select value={cashExchangeMode} onValueChange={(value) => setCashExchangeMode(value as 'warning' | 'strict')}>
                      <SelectTrigger id="cash-exchange-mode">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="warning">{t('Warning mode shows alerts but allows proceeding')}</SelectItem>
                        <SelectItem value="strict">{t('Strict mode blocks exchanges when cash is insufficient')}</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="cash-exchange-threshold">{t('Minimum cash threshold (SDG)')}</Label>
                    <Input
                      id="cash-exchange-threshold"
                      type="number"
                      min={0}
                      step={1}
                      value={cashExchangeMinThreshold}
                      onChange={(e) => setCashExchangeMinThreshold(e.target.value)}
                    />
                    <p className="text-xs text-muted-foreground">
                      {t('Minimum cash that must remain in drawer after exchange')}
                    </p>
                  </div>

                  <div className="flex items-center justify-between">
                    <div className="space-y-0.5">
                      <Label htmlFor="cash-exchange-admin-override">{t('Allow admin override')}</Label>
                      <p className="text-xs text-muted-foreground">
                        {t('Allow administrators to bypass strict validation')}
                      </p>
                    </div>
                    <Switch
                      id="cash-exchange-admin-override"
                      checked={cashExchangeAllowAdminOverride}
                      onCheckedChange={setCashExchangeAllowAdminOverride}
                    />
                  </div>

                  <div className="flex items-center justify-between">
                    <div className="space-y-0.5">
                      <Label htmlFor="cash-exchange-realtime">{t('Use real-time cash calculation')}</Label>
                      <p className="text-xs text-muted-foreground">
                        {t('Calculate available cash from current shift in real-time')}
                      </p>
                    </div>
                    <Switch
                      id="cash-exchange-realtime"
                      checked={cashExchangeUseRealtime}
                      onCheckedChange={setCashExchangeUseRealtime}
                    />
                  </div>

                  <Separator />

                  <div className="space-y-2">
                    <Label htmlFor="cash-calculation-mode">{t('Cash calculation template')}</Label>
                    <Select value={cashCalculationMode} onValueChange={(value) => setCashCalculationMode(value as 'shift_only' | 'shift_with_reserve')}>
                      <SelectTrigger id="cash-calculation-mode">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="shift_only">{t('Shift only - use current shift cash only')}</SelectItem>
                        <SelectItem value="shift_with_reserve">{t('Shift + Reserve - add cash reserve to shift cash')}</SelectItem>
                      </SelectContent>
                    </Select>
                    <p className="text-xs text-muted-foreground">
                      {t('Choose how to calculate available cash for exchanges')}
                    </p>
                  </div>

                  {cashCalculationMode === 'shift_with_reserve' && (
                    <div className="space-y-1.5">
                      <Label htmlFor="cash-reserve-amount">{t('Cash reserve amount (SDG)')}</Label>
                      <Input
                        id="cash-reserve-amount"
                        type="number"
                        min={0}
                        step={1}
                        value={cashReserveAmount}
                        onChange={(e) => setCashReserveAmount(e.target.value)}
                      />
                      <p className="text-xs text-muted-foreground">
                        {t('Amount of cash reserve to add to shift balance')}
                      </p>
                    </div>
                  )}

                  <div className="pt-4">
                    <Button
                      onClick={handleSaveCashExchangeValidation}
                      disabled={savingCashExchange}
                      className="gap-2"
                    >
                      {savingCashExchange ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Save className="h-4 w-4" />
                      )}
                      {t('Save')}
                    </Button>
                  </div>
                </div>
              </section>
            </div>
          </TabsContent>
        )}

        {/* ================================================================ */}
        {/* Security Tab                                                     */}
        {/* ================================================================ */}
        <TabsContent value="security" className="flex-1 overflow-hidden">
          <div className="h-full overflow-y-auto p-4 space-y-6">

            {/* ── Security Settings (admin only) ───────────────────────── */}
            {isAdmin && (
              <>
                <section className="space-y-4">
                  <div className="flex items-center gap-2">
                    <Lock className="h-4 w-4 text-muted-foreground" />
                    <h2 className="text-sm font-semibold">{t('Security Settings')}</h2>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {t('Session timeout and account lockout policy')}
                  </p>

                  <div className="grid gap-4 sm:grid-cols-3">
                    <div className="space-y-1.5">
                      <Label htmlFor="session-timeout">{t('Session Timeout (minutes)')}</Label>
                      <Input
                        id="session-timeout"
                        type="number"
                        min={0}
                        step={1}
                        value={sessionTimeout}
                        onChange={(e) => setSessionTimeout(e.target.value)}
                      />
                      <p className="text-xs text-muted-foreground">
                        {t('Asks for the password after this long without use, except during a sale. 0 turns it off.')}
                      </p>
                    </div>

                    <div className="space-y-1.5">
                      <Label htmlFor="lockout-attempts">{t('Lockout Attempts')}</Label>
                      <Input
                        id="lockout-attempts"
                        type="number"
                        min={1}
                        step={1}
                        value={lockoutAttempts}
                        onChange={(e) => setLockoutAttempts(e.target.value)}
                      />
                    </div>

                    <div className="space-y-1.5">
                      <Label htmlFor="lockout-duration">{t('Lockout Duration (minutes)')}</Label>
                      <Input
                        id="lockout-duration"
                        type="number"
                        min={1}
                        step={1}
                        value={lockoutDuration}
                        onChange={(e) => setLockoutDuration(e.target.value)}
                      />
                    </div>
                  </div>

                  <div className="flex items-center gap-3">
                    <Switch id="login-names" checked={loginNames} onCheckedChange={setLoginNames} />
                    <div>
                      <Label htmlFor="login-names">{t('Names on the login page')}</Label>
                      <p className="text-xs text-muted-foreground">
                        {t('Active users who have logged in on a computer choose their name there. Turned off, everybody types the username.')}
                      </p>
                    </div>
                  </div>

                  <div className="flex justify-end">
                    <SaveBtn saving={savingSecurity} onClick={handleSaveSecuritySettings} />
                  </div>
                </section>

                <Separator />
              </>
            )}

            {/* ── Change Password ─────────────────────────────────────── */}
            <section className="space-y-4">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-muted-foreground" />
                <h2 className="text-sm font-semibold">{t('Change Password')}</h2>
                {currentUser && (
                  <span className="text-xs text-muted-foreground">
                    ({currentUser.username})
                  </span>
                )}
              </div>

              <form onSubmit={handleChangePassword} className="space-y-3">
                <div className="grid gap-4 sm:grid-cols-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="current-password">{t('Current Password')}</Label>
                    <div className="relative">
                      <Input
                        id="current-password"
                        type={showCurrentPassword ? 'text' : 'password'}
                        value={currentPassword}
                        onChange={(e) => setCurrentPassword(e.target.value)}
                        placeholder={t('Enter current password')}
                        className="pe-10"
                      />
                      <button
                        type="button"
                        className="absolute inset-y-0 end-0 flex items-center px-3 text-muted-foreground hover:text-foreground"
                        onClick={() => setShowCurrentPassword(!showCurrentPassword)}
                        tabIndex={-1}
                      >
                        {showCurrentPassword ? (
                          <EyeOff className="h-4 w-4" />
                        ) : (
                          <Eye className="h-4 w-4" />
                        )}
                      </button>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="new-password">{t('New Password')}</Label>
                    <div className="relative">
                      <Input
                        id="new-password"
                        type={showNewPassword ? 'text' : 'password'}
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        placeholder={t('Minimum 8 characters')}
                        className="pe-10"
                      />
                      <button
                        type="button"
                        className="absolute inset-y-0 end-0 flex items-center px-3 text-muted-foreground hover:text-foreground"
                        onClick={() => setShowNewPassword(!showNewPassword)}
                        tabIndex={-1}
                      >
                        {showNewPassword ? (
                          <EyeOff className="h-4 w-4" />
                        ) : (
                          <Eye className="h-4 w-4" />
                        )}
                      </button>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="confirm-password">{t('Confirm Password')}</Label>
                    <Input
                      id="confirm-password"
                      type="password"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder={t('Re-enter new password')}
                    />
                    {confirmPassword && newPassword !== confirmPassword && (
                      <p className="flex items-center gap-1 text-xs text-destructive">
                        <AlertTriangle className="h-3 w-3" />
                        {t('Passwords do not match')}
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex justify-end">
                  <Button
                    type="submit"
                    disabled={
                      changingPassword ||
                      !currentPassword ||
                      newPassword.length < 8 ||
                      newPassword !== confirmPassword
                    }
                    className="gap-1.5"
                  >
                    {changingPassword ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <ShieldCheck className="h-4 w-4" />
                    )}
                    {t('Change Password')}
                  </Button>
                </div>
              </form>
            </section>

            <Separator />

            {/* ── Security Question ────────────────────────────────────── */}
            <section className="space-y-4">
              <h2 className="text-sm font-semibold">{t('Security Question')}</h2>
              <p className="text-xs text-muted-foreground">
                {t('Set a security question to recover your account if you forget your password')}
              </p>

              <form onSubmit={handleSetSecurityQuestion} className="space-y-3">
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label>{t('Question')}</Label>
                    <Select value={securityQuestion} onValueChange={setSecurityQuestion}>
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

                  <div className="space-y-1.5">
                    <Label htmlFor="security-answer">{t('Answer')}</Label>
                    <Input
                      id="security-answer"
                      value={securityAnswer}
                      onChange={(e) => setSecurityAnswer(e.target.value)}
                      placeholder={t('Your answer')}
                    />
                  </div>
                </div>

                <div className="flex justify-end">
                  <Button
                    type="submit"
                    disabled={savingSecurityQ || !securityAnswer.trim()}
                    className="gap-1.5"
                  >
                    {savingSecurityQ ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <ShieldCheck className="h-4 w-4" />
                    )}
                    {t('Set Security Question')}
                  </Button>
                </div>
              </form>
            </section>

            <Separator />

            {/* ── Guided Tours ──────────────────────────────────────────── */}
            <section className="space-y-4">
              <h2 className="text-sm font-semibold">{t('Guided Tours')}</h2>
              <p className="text-xs text-muted-foreground">
                {t('Replay guided tours to learn how to use different parts of the system')}
              </p>

              <div className="space-y-2">
                {getAvailableTours().map((tour) => (
                  <div
                    key={tour.id}
                    className="flex items-center justify-between rounded-md border px-4 py-3"
                  >
                    <div className="flex items-center gap-3">
                      {isCompleted(tour.id) ? (
                        <Check className="h-4 w-4 text-success" />
                      ) : (
                        <HelpCircle className="h-4 w-4 text-muted-foreground" />
                      )}
                      <div>
                        <p className="text-sm font-medium">{t(tour.name)}</p>
                        <p className="text-xs text-muted-foreground">{t(tour.description)}</p>
                      </div>
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => startTour(tour.id)}
                      className="gap-1.5"
                    >
                      <Play className="h-3.5 w-3.5" />
                      {isCompleted(tour.id) ? t('Replay') : t('Start')}
                    </Button>
                  </div>
                ))}
              </div>

              <div className="flex justify-end">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={resetAllTours}
                  className="gap-1.5"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  {t('Reset All Tours')}
                </Button>
              </div>
              </section>
            </div>
          </TabsContent>

      </Tabs>
    </div>
  );
}

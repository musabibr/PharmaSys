import { useTranslation } from 'react-i18next';
import { DeviceSetupForm } from '@/components/setup/DeviceSetupForm';

/** Whether this computer works alone, is the main one, or uses the data of another one. */
export function ComputersPage() {
  const { t } = useTranslation();
  return (
    <div className="max-w-2xl space-y-4">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{t('Computers')}</h1>
        <p className="text-sm text-muted-foreground">{t('Configure how this device connects to the PharmaSys database')}</p>
      </div>
      <DeviceSetupForm />
    </div>
  );
}

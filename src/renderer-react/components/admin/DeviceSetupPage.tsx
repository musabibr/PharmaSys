import { useTranslation } from 'react-i18next';
import { DeviceSetupForm } from '@/components/setup/DeviceSetupForm';

export function DeviceSetupPage() {
  const { t } = useTranslation();
  return (
    <div className="mx-auto max-w-2xl space-y-6 p-6">
      <div>
        <h1 className="text-2xl font-bold">{t('Device Setup')}</h1>
        <p className="text-muted-foreground">{t('Configure how this device connects to the PharmaSys database')}</p>
      </div>
      <DeviceSetupForm />
    </div>
  );
}

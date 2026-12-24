import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { api } from '@/api';

const TOLERATED_MINUTES = 5;

/** The main device dates every sale. If the clock of this computer differs, "today" isn't the same day on both. */
export function useClockCheck(): void {
  const { t } = useTranslation();
  useEffect(() => {
    api.connection?.getClockOffset().then((offset) => {
      const minutes = Math.round(Math.abs(offset) / 60_000);
      if (minutes < TOLERATED_MINUTES) return;
      toast.warning(t('The clock of this computer is wrong, or that of the main computer: they differ by {{minutes}} minutes. Please correct it in Windows.', { minutes }), { id: 'clock', duration: 60_000 });
    }).catch(() => {});
  }, [t]);
}

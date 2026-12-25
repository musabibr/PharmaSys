import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { HardDrive } from 'lucide-react';
import { api } from '@/api';
import type { CopyPlaces } from '@/api/types';
import { useIsAdmin } from '@/hooks/usePermission';
import { isolated } from '@/lib/utils';
import { dayText } from '@/lib/when';
import { Button } from '@/components/ui/button';

/** For administrators, when a broken computer would cost the shop too much. */
export function CopyReminder() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const isAdmin = useIsAdmin();
  const [places, setPlaces] = useState<CopyPlaces>();
  useEffect(() => { if (isAdmin) api.copies.getPlaces().then(setPlaces, () => { /* the next time */ }); }, [isAdmin]);
  if (!places?.due) return null;

  const last = [...places.keepers.map((k) => k.last), places.outside?.at].filter(Boolean).sort().pop();
  return (
    <div role="status" className="flex flex-wrap items-center gap-3 rounded-lg border border-amber-500/50 bg-amber-500/10 px-4 py-3">
      <HardDrive className="h-5 w-5 shrink-0 text-amber-700 dark:text-amber-400" aria-hidden />
      <p className="min-w-0 flex-1 basis-72">
        {last
          ? t('The last copy outside the main computer is from {{day}}. If that computer breaks, everything after that day is lost.', { day: isolated(dayText(last)) })
          : t('All data of the shop is on one computer. If it breaks or is stolen, everything is lost.')}
      </p>
      <Button size="sm" onClick={() => navigate('/settings', { state: { tab: 'backup' } })}>{t('Make a copy')}</Button>
    </div>
  );
}

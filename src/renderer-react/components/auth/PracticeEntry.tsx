import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { Crown, Pill, ShoppingCart, type LucideIcon } from 'lucide-react';
import type { UserRole } from '@/api/types';
import { useAuthStore } from '@/stores/auth.store';

const PEOPLE: Array<{ role: UserRole; Icon: LucideIcon; name: string; about: string }> = [
  { role: 'cashier', Icon: ShoppingCart, name: 'Cashier', about: 'Sells, and takes goods back' },
  { role: 'pharmacist', Icon: Pill, name: 'Pharmacist', about: 'Also the stock, the orders and the invoices' },
  { role: 'admin', Icon: Crown, name: 'Owner', about: 'Everything, also the money and the users' },
];

/** The login page of practice mode: no names, no passwords. */
export function PracticeEntry() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const practiseAs = useAuthStore((s) => s.practiseAs);
  const [entering, setEntering] = useState<UserRole | null>(null);
  const [error, setError] = useState('');

  async function enter(role: UserRole) {
    setEntering(role);
    setError('');
    navigate('/'); // the page of the one before may not be open to this one
    try {
      await practiseAs(role);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setEntering(null);
    }
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold">{t('Whose work do you want to practise?')}</h1>
        <p className="mt-1 text-muted-foreground">{t('The medicines, the customers and the money are invented. You can\'t break anything here.')}</p>
      </div>
      <div className="space-y-3">
        {PEOPLE.map(({ role, Icon, name, about }) => (
          <button key={role} type="button" disabled={entering !== null} onClick={() => void enter(role)}
            className="flex w-full items-center gap-4 rounded-xl border bg-card p-4 text-start hover:bg-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-60">
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-[#a21caf] text-white"><Icon className="h-6 w-6" /></span>
            <span><span className="block text-lg font-semibold">{t(name)}</span><span className="block text-sm text-muted-foreground">{t(about)}</span></span>
          </button>
        ))}
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </div>
  );
}

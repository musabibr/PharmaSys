import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { api } from '@/api';
import type { CountRoundDetails, MissingProduct } from '@/api/types';
import { Button } from '@/components/ui/button';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { quantityText } from './quantities';

/** Deciding on this many at once is worth a button. */
const MANY = 4;

interface Props {
  round: CountRoundDetails;
  /** The user may decide: look once more, or there is none. */
  editable: boolean;
  onChange: (round: CountRoundDetails) => void;
}

/** Products the system still has, although somebody has searched their shelf in vain. */
export function MissingProducts({ round, editable, onChange }: Props) {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const [busy, setBusy] = useState(false);
  const undecided = round.missing.filter((p) => !p.is_absent);

  const save = async (work: () => Promise<CountRoundDetails>) => {
    setBusy(true);
    try {
      onChange(await work());
      return true;
    } catch (err) {
      toast.error((err as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  };
  const setAbsent = (products: MissingProduct[], absent: boolean) => save(() => api.countRounds.setAbsent(round.id, products.map((p) => p.product_id), absent));
  const lookAgain = (p: MissingProduct, again: boolean) => save(() => api.countRounds.lookAgain(round.id, [p.product_id], again));

  const handleLook = async (p: MissingProduct) => {
    if (await lookAgain(p, true)) {
      toast.success(t('{{product}} is back on the map.', { product: p.name }), { action: { label: t('Undo'), onClick: () => { lookAgain(p, false); } } });
    }
  };
  const handleNone = async () => {
    const yes = await confirm({
      title: t('Is there none of these {{n}} products?', { n: undecided.length }),
      description: t('Their stock is set to 0 when the full count is finished.'),
      confirmLabel: t('There is none'),
    });
    if (yes) setAbsent(undecided, true);
  };

  return (
    <div className="rounded-md border">
      <ul className="max-h-72 divide-y overflow-y-auto">
        {round.missing.map((p) => (
          <li key={p.product_id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2 text-sm">
            <span className="min-w-48 flex-1 font-medium">{p.name}</span>
            <span className="text-muted-foreground">{t('In the system')}: {quantityText(p.stock_now, p)}</span>
            {p.is_absent ? (
              <>
                <span className="text-destructive">{t('Set to none')}</span>
                {editable && <Button size="sm" variant="ghost" className="h-7" disabled={busy} onClick={() => setAbsent([p], false)}>{t('Undo')}</Button>}
              </>
            ) : editable && (
              <span className="flex gap-2">
                <Button size="sm" variant="outline" className="h-7" disabled={busy} onClick={() => handleLook(p)}>{t('I will look again')}</Button>
                <Button size="sm" variant="outline" className="h-7 text-destructive" disabled={busy} onClick={() => setAbsent([p], true)}>{t('There is none')}</Button>
              </span>
            )}
          </li>
        ))}
      </ul>
      {editable && undecided.length >= MANY && (
        <div className="border-t p-2 text-end">
          <Button size="sm" variant="ghost" className="text-destructive" disabled={busy} onClick={handleNone}>{t('There is none of all {{n}}', { n: undecided.length })}</Button>
        </div>
      )}
    </div>
  );
}

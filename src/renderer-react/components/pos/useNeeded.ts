import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '@/api';
import type { NeededItem, Product } from '@/api/types';
import { useLiveRefresh } from '@/hooks/useLiveRefresh';
import { useStable } from '@/hooks/useStable';
import { isolated } from '@/lib/utils';
import { useAuthStore } from '@/stores/auth.store';
import type { TillNotice } from './useTill';

const REFRESH_SECONDS = 60;

/** What the shop needs: a sold-out product is written down where it is missed. */
export function useNeeded(tell: (notice: TillNotice) => void) {
  const { t } = useTranslation();
  const me = useAuthStore((s) => s.currentUser?.id);
  const [needed, setNeeded] = useState<ReadonlyMap<number | null, NeededItem>>(new Map());

  const load = useCallback(async () => {
    try {
      setNeeded(new Map((await api.orderList.getAll()).map((item) => [item.product_id, item])));
    } catch { /* selling doesn't depend on it */ }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useLiveRefresh(() => void load(), REFRESH_SECONDS, true);

  const toggle = useStable(async (product: Product) => {
    const item = needed.get(product.id);
    // A wrong click is taken back with another one, unless somebody has worked on it since.
    if (item && (item.source !== 'till' || item.user_id !== me || item.quantity !== null)) {
      tell({ text: t('{{name}} is on the list already', { name: isolated(product.name) }) });
      return;
    }
    try {
      if (item) await api.orderList.remove(item.id);
      else await api.orderList.add({ product_id: product.id, source: 'till' });
    } catch (err) {
      tell({ text: (err as Error).message, isError: true });
    }
    await load();
  });

  return { needed, toggle };
}

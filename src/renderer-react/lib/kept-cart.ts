import { toast } from 'sonner';
import { api } from '@/api';
import i18n from '@/i18n';
import { useCartStore } from '@/stores/cart.store';

/** After a crash or a power cut the cart is as it was. Unless it had been sold, and only the answer got lost. */
export async function takeUpCart(userId: number): Promise<void> {
  const cart = useCartStore.getState();
  if (!cart.openFor(userId)) return;
  const { id } = useCartStore.getState();
  try {
    const sale = await api.transactions.getByCart(id);
    if (useCartStore.getState().id !== id) return; // cleared or sold meanwhile
    if (sale) {
      useCartStore.getState().clear();
      toast.success(i18n.t('Your last sale was saved: receipt {{number}}. The cart is empty again.', { number: sale.transaction_number }), { duration: 15_000 });
    } else {
      toast.info(i18n.t('Your cart is back as you left it.'), { duration: 8_000 });
    }
  } catch { /* the server sells a cart once in any case */ }
}

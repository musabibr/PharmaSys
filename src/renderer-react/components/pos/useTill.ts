import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '@/api';
import type { HeldSale, Product, Transaction } from '@/api/types';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { usePrompt } from '@/components/ui/prompt-dialog';
import { useStable } from '@/hooks/useStable';
import { buildSale, type CheckoutForm } from '@/lib/checkout';
import { printAfterSale, usePrinting } from '@/lib/print-receipt';
import { formatQuantity, isolated } from '@/lib/utils';
import { useCartStore, type CartExtras, type CartItem } from '@/stores/cart.store';
import { receiptNumber, shortNumber } from '../../../core/common/receipt-code';
import { oneOf, stockOf, unitFor, type Unit } from './selling';

export interface TillNotice {
  text: string;
  isError?: boolean;
  undo?: () => void | Promise<void>;
  /** The receipt that was scanned in place of a product. */
  receipt?: string;
}

/** The sale that was finished last, until the next one begins. */
export interface LastSale {
  sale: Transaction;
  change: number;
  cart: { items: CartItem[]; extras: CartExtras };
}

/** So long is something said that asks for nothing. */
const TOLD_MS = 6000;

const cart = () => useCartStore.getState();
/** Puts the cart back as it is now. */
const cartAsItIs = () => { const { id, items, extras } = cart(); return () => cart().load({ id, items, extras }); };

/** Everything that happens at the till between two customers. */
export function useTill(search: React.RefObject<HTMLInputElement>) {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const prompt = usePrompt();
  const [query, setQuery] = useState('');
  const [notice, setNotice] = useState<TillNotice | null>(null);
  const [last, setLast] = useState<LastSale | null>(null);

  const name = (product: { name: string }) => isolated(product.name);
  const toSearch = () => search.current?.focus();
  const fail = (err: unknown) => setNotice({ text: err instanceof Error ? err.message : String(err), isError: true });

  useEffect(() => {
    if (!notice || notice.undo || notice.receipt) return;
    const timer = setTimeout(() => setNotice(null), TOLD_MS);
    return () => clearTimeout(timer);
  }, [notice]);

  // One after the other: ten fast scans arrive in their order, and none of them is lost.
  const turn = useRef(Promise.resolve());
  const inTurn = (work: () => Promise<void>) => { turn.current = turn.current.then(work).catch(fail); return turn.current; };

  // ─── Goods ──────────────────────────────────────────────────────────────────

  async function put(product: Product, unit?: Unit): Promise<boolean> {
    const batches = await api.batches.getAvailable(product.id);
    if (batches.length === 0) {
      setQuery(product.name); // there it says what can be done
      setNotice({ text: t('{{name}} is sold out', { name: name(product) }), isError: true });
      return false;
    }
    const stock = stockOf(batches);
    const item = oneOf(product, batches, unit ?? unitFor(product, cart().items, stock));
    if (item.unit_price <= 0) {
      setNotice({ text: t('{{name}} has no price yet. It is set in Stock.', { name: name(product) }), isError: true });
      return false;
    }
    if (cart().addItem(item).clamped) { tooMany(item); return false; }
    setQuery('');
    setNotice(null);
    setLast(null);
    return true;
  }

  const add = useStable((product: Product, unit?: Unit) => inTurn(async () => {
    await put(product, unit);
    toSearch();
  }));

  const scan = useStable((code: string) => inTurn(async () => {
    const product = await api.products.findByBarcode(code);
    const receipt = receiptNumber(code);
    if (product) await put(product);
    else if (receipt) setNotice({ text: t('This is the receipt of sale {{number}}', { number: isolated(shortNumber(receipt)) }), receipt });
    else setNotice({ text: t('No product has the barcode {{code}}', { code: isolated(code) }), isError: true });
  }));

  /** Sells what the cashier holds in the hand, although the records say that there is none. */
  const sellFound = useStable(async (product: Product, units: number, expiry?: string) => {
    const before = cartAsItIs();
    const { undo_id } = await api.batches.addFound(product.id, units, expiry);
    await inTurn(async () => {
      if (!(await put(product, units < product.conversion_factor ? 'child' : undefined))) return;
      setNotice({
        text: t('The stock said 0. You found {{quantity}}: that is saved with your name.', { quantity: formatQuantity(units, product.parent_unit, product.child_unit, product.conversion_factor) }),
        undo: async () => { await api.batches.undo(undo_id); before(); },
      });
    });
    toSearch();
  });

  const tooMany = (item: CartItem) => setNotice({
    text: t('Only {{quantity}} left of {{name}}', {
      quantity: item.stock_base === undefined ? item.availableStock ?? 0 : formatQuantity(item.stock_base, item.parent_unit, item.child_unit, item.conversion_factor),
      name: isolated(item.product_name),
    }), isError: true,
  });

  const setQuantity = useStable((index: number, quantity: number) => {
    if (cart().updateQuantity(index, quantity).clamped) tooMany(cart().items[index]);
    else if (notice?.isError) setNotice(null);
  });

  const setUnit = useStable((index: number, unit: Unit) => {
    const item = cart().items[index];
    if (cart().setUnit(index, unit).clamped) tooMany(item);
    toSearch();
  });

  const remove = useStable((index: number) => {
    const undo = cartAsItIs();
    const item = cart().items[index];
    cart().removeItem(index);
    setNotice({ text: t('{{name}} is out of the cart', { name: isolated(item.product_name) }), undo });
  });

  const clear = useStable(() => {
    const undo = cartAsItIs();
    cart().clear();
    setNotice({ text: t('The cart is empty again'), undo });
    toSearch();
  });

  const undo = useStable(() => inTurn(async () => {
    await notice?.undo?.();
    setNotice(null);
    toSearch();
  }));

  // ─── Customers who wait ─────────────────────────────────────────────────────

  async function putAside(note?: string): Promise<void> {
    const { id, items, extras } = cart();
    if (items.length === 0) return;
    await api.held.save(items, note, { id, ...extras });
    cart().clear();
  }

  const hold = useStable(async () => {
    const note = await prompt({ title: t('Hold sale'), description: t('Customer note (optional)'), confirmLabel: t('Hold') });
    if (note === null) return;
    await inTurn(async () => {
      await putAside(note.trim() || undefined);
      setLast(null);
      setNotice({ text: t('Sale held successfully') });
      toSearch();
    });
  });

  /**
   * Takes up a held sale in place of the cart on the screen. Only then it isn't
   * held any more, so that nothing gets lost when somebody says no.
   */
  const takeUp = useStable(async (sale: HeldSale): Promise<boolean> => {
    const isWanted = cart().items.length === 0
      || await confirm({ description: t('Your current cart has items. Retrieving will replace them. Continue?') });
    if (!isWanted) return false;
    await inTurn(async () => {
      const { id, ...extras } = sale.cart ?? {};
      cart().load({ id, items: sale.items as CartItem[], extras });
      setLast(null);
      setNotice({ text: t('Sale retrieved') });
      try {
        await api.held.delete(sale.id);
      } catch (err) {
        if ((err as { code?: string }).code !== 'NOT_FOUND') throw err; // it goes by itself when the cart is sold
        cart().clear();
        setNotice({ text: t('This sale was taken up on another computer'), isError: true });
      }
      toSearch();
    });
    return true;
  });

  // ─── Paying ─────────────────────────────────────────────────────────────────

  /**
   * Sells what was on the screen. Fails with what is wrong; then the cart is
   * still there. What is scanned meanwhile waits for the next customer.
   */
  const finish = useStable((shown: CartItem[], form: CheckoutForm, change: number): Promise<void> => {
    const sold = turn.current.then(async () => {
      const { id, items, extras } = cart();
      if (items !== shown) throw new Error(t('The cart has changed. Look at the total again.'));
      const sale = await api.transactions.create(buildSale(items, form, id));
      setLast({ sale, change, cart: { items, extras } });
      void printAfterSale(sale);
      setNotice(null);
      cart().clear();
      toSearch();
    });
    turn.current = sold.catch(() => undefined);
    return sold;
  });

  /** Cancels the last sale and puts its goods back into the cart. */
  const takeBack = useStable(() => inTurn(async () => {
    if (!last) return;
    await api.transactions.void(last.sale.id, t('Taken back at the till'));
    usePrinting.setState({ told: null });
    await putAside();
    cart().load(last.cart);
    setLast(null);
    setNotice({ text: t('Sale {{number}} is cancelled. Its goods are in the cart again.', { number: last.sale.transaction_number }) });
  }));

  return {
    query, setQuery, notice, setNotice, last,
    add, scan, sellFound, setQuantity, setUnit, remove, clear, undo, hold, takeUp, finish, takeBack,
  };
}

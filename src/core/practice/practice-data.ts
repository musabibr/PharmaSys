import { randomBytes } from 'crypto';
import type { Repositories }     from '../repositories/sql/index';
import type { ServiceContainer } from '../services/index';
import type { UserRole }         from '../types/models';
import { packPrice, unitPrice }  from '../common/batch-prices';
import { addDaysISO, todayLocalISO } from '../common/dates';
import { endOfMonthISO }         from '../common/expiry';
import { PRESETS }               from '../common/rights';
import { lineAmounts }           from '../common/sale-math';
import { PracticeRepository }    from './practice.repository';
import { CATEGORIES, PRODUCTS, WORDS, practiceBarcode, type SupplierNo } from './practice-stock';

export type PracticeLanguage = 'en' | 'ar';

/** Who one can practise as. */
export const PRACTICE_USERS: Record<UserRole, string> = { cashier: 'amal', pharmacist: 'samir', admin: 'kamal' };

const DAYS = 14;
const SALES_PER_SHIFT = 7;
const DRAWER = 20_000;

/** Random, but the same every time, so that everybody finds the same shop. */
function dice(seed: number) {
  const next = () => (seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648) / 2_147_483_648;
  return {
    int: (from: number, to: number) => from + Math.floor(next() * (to - from + 1)),
    one: <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)],
    /** The first ones come much more often. */
    popular: <T>(list: readonly T[]): T => list[Math.floor(next() ** 1.7 * list.length)],
  };
}

/** The last day of the month that is so many months from now: -1 is last month. */
function endOfMonth(today: string, months: number): string {
  const month = Number(today.slice(0, 4)) * 12 + Number(today.slice(5, 7)) - 1 + months;
  return endOfMonthISO(Math.floor(month / 12), (month % 12) + 1);
}

/**
 * An invented pharmacy that has been open for two weeks, in an empty database.
 * Everything goes through the services, like in a shop, and is then put on the
 * day it is meant for. So the stock, the drawers and the reports are right.
 */
export async function createPracticeData(repos: Repositories, services: ServiceContainer, language: PracticeLanguage): Promise<void> {
  const today = todayLocalISO();
  const day = (ago: number) => addDaysISO(today, -ago);
  const time = (ago: number, minutes: number) =>
    `${day(ago)} ${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}:00`;
  const word = (text: { en: string; ar: string }) => text[language];
  const { int, one, popular } = dice(7);
  const past = new PracticeRepository(repos.base);
  const moveTo = (when: string) => past.moveTo(when);
  await past.begin();

  for (const [key, value] of [['business_name', word(WORDS.shop)], ['receipt_footer', word(WORDS.footer)]]) await services.settings.set(key, value, 1);
  await past.renameAdmin(PRACTICE_USERS.admin, word(WORDS.admin));
  const boss = (await repos.user.findByUsername(PRACTICE_USERS.admin))!.id;
  const staff = async (role: 'cashier' | 'pharmacist') => (await services.user.create({
    username: PRACTICE_USERS[role], full_name: word(WORDS[role]), role,
    // Nobody logs in with it: one chooses who to be.
    password: `${randomBytes(16).toString('hex')}Aa1`,
    permissions: [...PRESETS.find((preset) => preset.id === role)!.permissions],
  }, boss)).id;
  const cashier = await staff('cashier'), pharmacist = await staff('pharmacist');
  const suppliers: number[] = [];
  for (const [i, name] of WORDS.suppliers.entries()) suppliers.push((await services.purchase.createSupplier({ name: word(name), phone: `0555-010-10${i + 1}` }, boss)).id);
  await moveTo(time(DAYS + 6, 9 * 60));

  // ── Goods ──
  const goods: Array<{ id: number; packSize: number; product: (typeof PRODUCTS)[number] }> = [];
  const invoice = async (ago: number, supplier: SupplierNo, lines: Array<{ index: number; packs: number; months: number }>, pay: 'cash' | 'half' | number) => {
    const items = lines.map(({ index, packs, months }) => {
      const { name, generic, category, units: [pack, small, size = 1], cost, price, is } = PRODUCTS[index];
      return {
        ...(goods[index] ? { product_id: goods[index].id } : { new_product: {
          name, generic_name: generic || undefined, category_name: word(CATEGORIES[category]), barcode: practiceBarcode(index),
          parent_unit: pack, child_unit: small, conversion_factor: size, min_stock_level: (is === 'low' ? 6 : 3) * size,
        } }),
        quantity: packs, cost_per_parent: cost, selling_price_parent: price,
        expiry_date: endOfMonth(today, months), batch_number: `P${ago}${String(index + 1).padStart(3, '0')}`,
      };
    });
    const total = items.reduce((sum, item) => sum + item.quantity * item.cost_per_parent, 0);
    const half = Math.round(total / 2);
    await services.purchase.createPurchase({
      supplier_id: suppliers[supplier], invoice_reference: `${supplier + 1}${String(500 - ago * 7).padStart(4, '0')}`, purchase_date: day(ago), total_amount: total, items,
      ...(pay === 'cash' ? { payment_plan: { type: 'full', payment_method: 'cash' } }
        : pay === 'half' ? {
          payment_plan: { type: 'installments', installments: [{ due_date: day(ago), amount: half }, { due_date: day(-5), amount: total - half }] },
          initial_payment: { amount: half, payment_method: 'cash' as const },
        } : { payment_plan: { type: 'installments', installments: [{ due_date: day(pay), amount: total }] } }),
    }, boss);
    await moveTo(time(ago, 10 * 60 + int(0, 50)));
  };
  const ofSupplier = (supplier: SupplierNo) => PRODUCTS.flatMap((p, index) => (p.supplier === supplier ? [{ index, packs: p.packs, months: p.is === 'expired' ? 14 : p.months }] : []));
  for (const [supplier, pay] of [[0, 'half'], [1, 'cash'], [2, 2]] as const) {
    await invoice(DAYS + 1, supplier, ofSupplier(supplier), pay);
    for (const { id, name, conversion_factor } of await repos.product.getAll()) {
      const index = PRODUCTS.findIndex((p) => p.name === name);
      goods[index] = { id, packSize: conversion_factor ?? 1, product: PRODUCTS[index] };
    }
  }

  // ── Two weeks of sales ──
  const everyday = goods.filter(({ product }) => !product.is);
  const sale = async (user: number, role: UserRole, wanted: Array<{ id: number; quantity: number; unit: 'parent' | 'child'; discount?: number }>, bank: boolean) => {
    const items = [];
    for (const { id, quantity, unit, discount = 0 } of wanted) {
      const [batch] = await repos.batch.getAvailableByProduct(id);
      items.push({
        product_id: id, quantity, unit_type: unit, discount_percent: discount,
        unit_price: unit === 'parent' ? packPrice(batch) : unitPrice(batch), conversion_factor: goods.find((g) => g.id === id)!.packSize,
      });
    }
    const total = items.reduce((sum, item) => sum + lineAmounts(item.unit_price, item.quantity, item.discount_percent).net, 0);
    return await services.transaction.createSale({
      transaction_type: 'sale', subtotal: total, total_amount: total, items,
      ...(bank ? { payment_method: 'bank_transfer', bank_name: 'Bank of Khartoum (BoK)', reference_number: String(int(10_000_000, 99_999_999)), bank_received_amount: total }
        : { payment_method: 'cash', cash_tendered: Math.ceil(total / 5000) * 5000 }),
    }, user, role);
  };

  for (let ago = DAYS; ago >= 1; ago--) {
    for (const [user, role, from, to] of [[cashier, 'cashier', 8 * 60, 15 * 60], [pharmacist, 'pharmacist', 15 * 60, 22 * 60]] as const) {
      const shift = await services.shift.open(user, DRAWER);
      await moveTo(time(ago, from + int(0, 8)));
      const count = SALES_PER_SHIFT + int(-2, 2);
      for (let i = 0; i < count; i++) {
        const products = new Set(Array.from({ length: one([1, 1, 2, 2, 3]) }, () => popular(everyday)));
        const lines = [...products].map(({ id, packSize }) => {
          const small = packSize > 1 && int(1, 100) <= 60;
          return { id, unit: small ? 'child' as const : 'parent' as const, quantity: small ? int(1, Math.min(3, packSize)) : one([1, 1, 1, 2]), discount: role === 'pharmacist' && int(1, 10) === 1 ? 5 : 0 };
        });
        const sold = await sale(user, role, lines, int(1, 100) <= 35);
        await moveTo(time(ago, from + 12 + Math.floor((to - from - 40) * i / count) + int(0, 15)));
        if (ago === 8 && role === 'cashier' && i === 3) {
          const [first] = sold.items!;
          await services.transaction.createReturn({ original_transaction_id: sold.id, items: [{ batch_id: first.batch_id!, unit_type: first.unit_type, quantity: 1 }], notes: word(WORDS.wrong) }, user, role);
          await moveTo(time(ago, to - 38));
        }
      }
      if (role === 'cashier' && (ago === 5 || ago === 4)) {
        const gone = goods.filter(({ product }) => product.is === 'sold out')[ago - 4];
        await sale(user, role, [{ id: gone.id, quantity: gone.product.packs, unit: 'parent' }], false);
        await moveTo(time(ago, to - 30));
      }
      const spent = ({ 12: ['Utilities', WORDS.power, 45_000], 9: ['Transport', WORDS.taxi, 6000], 6: ['Supplies', WORDS.bags, 4500], 2: ['Other', WORDS.water, 2500] } as const)[ago as 12];
      if (role === 'pharmacist' && spent) {
        const [category, what, amount] = spent;
        const { id } = (await services.expense.getCategories()).find(({ name }) => name === category)!;
        await services.expense.create({ category_id: id, amount, description: word(what), expense_date: day(ago), payment_method: ago === 12 ? 'bank_transfer' : 'cash' }, user);
        await moveTo(time(ago, to - 28));
      }
      const { expected_cash } = await services.shift.getExpectedCash(shift.id);
      const toBank = Math.floor((expected_cash - DRAWER) / 10_000) * 10_000;
      if (toBank > 0) {
        await services.expense.createCashDrop({ amount: toBank, reason: word(WORDS.bank) }, user);
        await moveTo(time(ago, to - 15));
      }
      const short = ago === 1 && role === 'pharmacist' ? 500 : 0;
      await services.shift.close(shift.id, expected_cash - Math.max(toBank, 0) - short, short ? word(WORDS.missing) : null, user, role);
      await moveTo(time(ago, to - 5));
      await past.closedAt(shift.id, time(ago, to - 5));
    }
    if (ago === 6) await invoice(ago, 0, [0, 1, 6, 17, 23, 34].map((index) => ({ index, packs: 20, months: 26 })), -21);
    if (ago === 2) await invoice(ago, 1, [8, 10, 12, 14].map((index) => ({ index, packs: 10, months: 24 })), 'cash');
    if (ago === 5) {
      const [batch] = await repos.batch.getAvailableByProduct(goods.find(({ product }) => product.name.startsWith('Betadine'))!.id);
      await services.batch.reportDamage(batch.id, 1, word(WORDS.broken), 'damage', pharmacist);
      await moveTo(time(ago, 16 * 60 + 20));
    }
  }

  // ── Today ──
  const old = goods.find(({ product }) => product.is === 'expired')!;
  const [batch] = await repos.batch.getAvailableByProduct(old.id);
  await invoice(1, 1, [{ index: goods.indexOf(old), packs: 10, months: 20 }], 'cash');
  await past.setExpiry(batch.id, endOfMonth(today, -1));
  // The other one that is sold out is left for the first page to point at.
  await services.orderList.add({ product_id: goods.find(({ product }) => product.is === 'sold out')!.id, source: 'till' }, cashier);
  await services.orderList.add({ name: word(WORDS.wanted), source: 'list' }, pharmacist);
  await moveTo(time(1, 21 * 60));
  await past.finish();
}

/**
 * A day's work in a shop, through one of the two bridges: every method they offer, with all answers and refusals.
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { ServiceContainer } from '@core/services/index';
import type { PharmaSysApi } from '@/api/types';
import { addDaysISO, todayLocalISO } from '@core/common/dates';
import { createTestContext } from '../../helpers/test-db';
import { methodsOf } from './bridges';

const today = todayLocalISO();
const from = addDaysISO(today, -30);

/** Everything the app can do, in an order that makes sense in a shop. */
async function workday(ask: (method: string, ...args: any[]) => Promise<any>) {
  // Before and after logging in
  await ask('app.info');
  await ask('auth.getCurrentUser');
  await ask('products.getAll'); // refused
  await ask('auth.login', 'admin', 'wrong');
  await ask('auth.getLoginUsers', ['ADMIN', 'nobody']);
  await ask('auth.login', 'admin', 'admin123');
  await ask('auth.getCurrentUser');
  await ask('auth.changePassword', 'wrong', 'new-secret-1');
  await ask('auth.changePassword', 'admin123', 'new-secret-1');
  await ask('auth.setSecurityQuestion', 'Which city?', 'Khartoum');
  await ask('auth.getSecurityQuestion', 'admin');
  await ask('auth.resetPasswordWithSecurityAnswer', 'admin', 'Omdurman', 'new-secret-2');
  await ask('auth.resetPasswordWithSecurityAnswer', 'admin', 'khartoum', 'new-secret-2');
  await ask('auth.logout');
  await ask('auth.login', 'admin', 'new-secret-2');

  // Users
  const user = await ask('users.create', { username: 'sara', full_name: 'Sara', role: 'cashier', password: 'secret-123', permissions: ['pos.sales'] });
  await ask('users.create', { username: 'sara', full_name: 'Again', role: 'cashier', password: 'secret-123' });
  await ask('users.update', user.id, { full_name: 'Sara A.', is_active: 0 });
  await ask('users.resetPassword', user.id, 'secret-456');
  await ask('users.unlockAccount', user.id);
  await ask('users.getById', user.id);
  await ask('users.getById', 9999);
  await ask('users.getAll');

  // Settings
  await ask('settings.set', 'business_name', 'Our Pharmacy');
  await ask('settings.get', 'business_name');
  await ask('settings.get', 'missing');
  await ask('settings.getAll');

  // Products
  const category = await ask('categories.create', 'Test Drugs');
  await ask('categories.update', category.id, 'Tested Drugs');
  await ask('categories.getAll');
  const product = await ask('products.create', {
    name: 'Saline 0.9%', barcode: '0123456', category_id: category.id, parent_unit: 'Box', child_unit: 'Bag', conversion_factor: 10, min_stock_level: 20,
  });
  const other = await ask('products.create', { name: 'Gauze', parent_unit: 'Pack', child_unit: 'Piece', conversion_factor: 1 });
  await ask('products.create', { name: '' });
  await ask('products.update', product.id, { min_stock_level: 30 });
  await ask('products.getAll');
  await ask('products.getList', { category_id: category.id, sort_by: 'name', sort_dir: 'desc', page: 1, limit: 5 });
  await ask('products.getList', { search: '0.9%' });
  await ask('products.getList');
  await ask('products.getStockList', { show: 'soon', category_id: category.id, page: 1, limit: 5 });
  await ask('products.getById', product.id);
  await ask('products.search', '0.9%');
  await ask('products.findByBarcode', '0123456');
  await ask('products.findByBarcode', 'no/such code');
  await ask('products.getReplacements', product.id);
  const imported = await ask('products.bulkCreate', [
    { name: 'Imported A', parent_unit: 'Box', child_unit: 'Strip', conversion_factor: 3, expiry_date: '2040-01-31', quantity_base: 9, cost_per_parent: 100, selling_price_parent: 150 },
    { name: 'Imported B', parent_unit: 'Box', child_unit: 'Strip', conversion_factor: 1, expiry_date: '2040-01-31', quantity_base: 0, cost_per_parent: 100, selling_price_parent: 150 },
  ]);
  await ask('products.getDeleteInfo', product.id);

  // Batches
  const batch = await ask('batches.create', { product_id: product.id, batch_number: 'B-1', expiry_date: '2040-06-30', quantity_base: 1000, cost_per_parent: 5000, selling_price_parent: 7000 });
  const soon = await ask('batches.create', { product_id: product.id, batch_number: 'B-2', expiry_date: addDaysISO(today, 20), quantity_base: 50, cost_per_parent: 5000, selling_price_parent: 7000 });
  await ask('batches.update', batch.id, { selling_price_parent_override: 7500 });
  await ask('batches.getByProduct', product.id);
  await ask('batches.getAvailable', product.id);
  await ask('batches.getAllAvailable', { category_id: category.id, page: 1, limit: 10 });
  await ask('batches.getAllAvailable', { search: 'B-1' });
  await ask('batches.getExpiring', 60);
  await ask('batches.getReturns', 6);
  await ask('batches.getExpired');
  await ask('batches.updatePricesByProduct', { productId: product.id, sellingPriceParent: 8000 });
  const prices = { mode: 'increase_current', percent: 10, rounding: 50, exclude_category_ids: [category.id] };
  await ask('batches.previewBulkPriceUpdate', prices);
  await ask('batches.applyBulkPriceUpdate', prices);
  await ask('batches.applyManualPriceUpdate', [{ product_id: product.id, selling_price_parent: 9000 }]);

  // Damage
  await ask('inventory.reportDamage', batch.id, 5, 'broken', 'damage');
  await ask('inventory.reportDamage', batch.id, 5, 'recount', 'correction');
  await ask('inventory.reportDamage', batch.id, 100000, 'too many', 'damage');
  await ask('batches.getOverview');
  const out = await ask('inventory.takeOut', [{ batch_id: batch.id, quantity_base: 5 }], 'broken', 'damage');
  await ask('batches.undo', out.undo_id);
  await ask('batches.undo', out.undo_id);
  await ask('batches.addFound', other.id, 1); // never had a batch
  const inHand = await ask('batches.addFound', product.id, 2);
  await ask('batches.undo', inHand.undo_id);
  await ask('inventory.takeOut', [], 'nothing', 'damage');
  const adjustments = await ask('inventory.getAdjustments', { product_id: product.id, type: 'damage', page: 1, limit: 1 });
  await ask('inventory.reverseAdjustment', adjustments.data[0].id);
  await ask('inventory.getAdjustments');

  // Selling
  const sale = (extra: object = {}) => ({
    items: [
      { product_id: product.id, quantity: 2, unit_type: 'parent', unit_price: 9000, discount_percent: 10 },
      { product_id: product.id, quantity: 3, unit_type: 'child', unit_price: 900, discount_percent: 0 },
    ],
    transaction_type: 'sale', subtotal: 18_900, discount_amount: 100, total_amount: 18_800, payment_method: 'cash', cash_tendered: 20_000, ...extra,
  });
  await ask('transactions.create', sale()); // no shift open
  await ask('shifts.getLastCash');
  await ask('shifts.getCurrent');
  await ask('connection.getDevices');
  await ask('connection.getClockDoubt');
  await ask('connection.confirmClock');
  await ask('copies.getPlaces');
  await ask('copies.remove', 'unknown');
  const { id: shiftId } = await ask('shifts.open', 10_000);
  await ask('shifts.updateOpeningAmount', shiftId, 20_000, 'miscounted');
  await ask('shifts.getCurrent');
  const sold = await ask('transactions.create', sale());
  const bank = await ask('transactions.create', sale({ payment_method: 'bank_transfer', bank_name: '12', reference_number: '001' }));
  await ask('transactions.create', sale({ items: [] }));
  await ask('transactions.getById', sold.id);
  await ask('transactions.getByCart', 'a-cart-nobody-sold');
  await ask('transactions.createReturn', { original_transaction_id: sold.id, items: [{ batch_id: sold.items[0].batch_id, quantity: 4, unit_type: 'child' }], notes: 'wrong size' });
  await ask('transactions.getForReturn', sold.id);
  await ask('transactions.findForReturn', sold.transaction_number);
  await ask('transactions.findForReturn', '1');
  await ask('transactions.findForReturn', product.name);
  await ask('transactions.void', bank.id, 'mistake');
  await ask('transactions.void', bank.id, 'again');
  await ask('transactions.getAll', { start_date: from, end_date: today, transaction_type: 'sale', is_voided: false, min_amount: 1000, max_amount: 1_000_000, page: 1, limit: 10 });
  await ask('transactions.getAll', { is_voided: true });
  await ask('transactions.getAll', { shift_id: shiftId, search: sold.transaction_number });
  await ask('transactions.getAll');
  await ask('transactions.getSalesByProduct', { product_ids: [product.id, other.id], start_date: from, end_date: today, page: 1, limit: 2 });
  await ask('transactions.getSalesByProduct', { batch_id: soon.id, user_id: 1, transaction_type: 'return' });
  await ask('transactions.getSalesByProduct');
  for (let i = 0; i < 2; i++) await ask('transactions.create', sale());
  const [doubled] = byNumber(await ask('transactions.getDoubled'));
  const pair = [doubled.first.id, doubled.second.id];
  await ask('transactions.setReal', [pair], true);
  await ask('transactions.setReal', [pair], false);
  await ask('transactions.cancelDoubled', [pair]);
  await ask('transactions.cancelDoubled', [pair]);
  await ask('held.save', [{ product_id: product.id, quantity: 1 }], 'Mr. Ahmed');
  await ask('held.save', [{ product_id: product.id, quantity: 1, unit_price: 500 }], 'Mr. Ali', { id: 'cart-of-ali', discount: 100, phone: '091', notes: 'comes back' });
  const held = await ask('held.getAll');
  await ask('held.delete', held[0].id);

  // Money
  await ask('cashDrops.create', 500, 'to the safe');
  await ask('cashDrops.getByShift', shiftId);
  await ask('cashExchanges.getValidationSettings');
  await ask('settings.set', 'cash_exchange_validation_mode', 'strict');
  await ask('settings.set', 'cash_exchange_min_threshold', '100');
  await ask('cashExchanges.validateCashAvailability', { amount: 1000, shiftId });
  await ask('cashExchanges.validateCashAvailability', { amount: 10_000_000, shiftId, adminOverride: true });
  const exchange = await ask('cashExchanges.create', { bank_name: '12', reference_number: '555', bank_amount: 1000, cash_amount: 1000 });
  await ask('cashExchanges.getById', exchange.id);
  await ask('cashExchanges.create', { bank_name: '12', reference_number: '4821 3377', bank_amount: 1000, cash_amount: 1000 });
  await ask('cashExchanges.getTransferUse', '48213377', '12');
  await ask('cashExchanges.getTransferUse', '48213377', 'Another & Co');
  await ask('cashExchanges.getTransferUse', '555', '12');
  await ask('transactions.create', sale({ payment_method: 'bank_transfer', bank_name: '12', reference_number: '48213377' })); // refused
  await ask('cashExchanges.getAll', { shift_id: shiftId, bank_name: '12', page: 1, limit: 5 });
  await ask('cashExchanges.getAll');
  const kind = await ask('expenses.createCategory', 'Fuel');
  await ask('expenses.updateCategory', kind.id, 'Diesel');
  await ask('expenses.getCategories');
  const expense = await ask('expenses.create', { category_id: kind.id, amount: 700, description: '100', payment_method: 'cash', expense_date: today });
  await ask('expenses.update', expense.id, { amount: 800 });
  await ask('expenses.getAll', { category_id: kind.id, is_recurring: 0, search: '100', start_date: from, end_date: today, page: 1, limit: 5 });
  await ask('expenses.getAll');
  await ask('expenses.delete', expense.id, 'entered twice');
  const spare = await ask('expenses.createCategory', 'Spare');
  await ask('expenses.deleteCategory', spare.id);
  const daily = await ask('recurringExpenses.create', { name: 'Cleaning', category_id: kind.id, amount_type: 'daily', amount: 50 });
  const rent = await ask('recurringExpenses.create', { name: 'Rent', category_id: kind.id, amount_type: 'monthly', amount: 30_000, day_of_month: 1 });
  await ask('recurringExpenses.update', rent.id, { name: 'Shop rent', category_id: kind.id, amount_type: 'monthly', amount: 31_000, day_of_month: 1 });
  await ask('recurringExpenses.toggleActive', rent.id);
  await ask('recurringExpenses.toggleActive', rent.id);
  await ask('recurringExpenses.getAll');
  await ask('recurringExpenses.preview');
  await ask('recurringExpenses.generate', [rent.id]);
  await ask('recurringExpenses.preview'); // the other one is still due
  await ask('recurringExpenses.generate', [daily.id]);
  await ask('recurringExpenses.generate');
  await ask('recurringExpenses.delete', daily.id);

  // Purchases
  const supplier = await ask('suppliers.create', { name: 'Blue Nile', phone: '0912' });
  await ask('suppliers.update', supplier.id, { name: 'Blue Nile Pharma' });
  await ask('suppliers.getById', supplier.id);
  const unused = await ask('suppliers.create', { name: 'Unused' });
  await ask('suppliers.delete', unused.id);
  await ask('suppliers.getAll');
  await ask('suppliers.getAll', true);
  const line = { product_id: product.id, quantity: 10, cost_per_parent: 5000, selling_price_parent: 9000, expiry_date: '2041-03-31', batch_number: 'P-1' };
  const invoice = (over: object = {}) => ({
    supplier_id: supplier.id, invoice_reference: '77', purchase_date: today, total_amount: 50_000, items: [line],
    payment_plan: { type: 'installments', installments: [{ amount: 20_000, due_date: today }, { amount: 30_000, due_date: addDaysISO(today, 3) }] }, ...over,
  });
  const purchase = await ask('purchases.create', invoice({ pending_items: [{ raw_data: '{"name":"Unknown A"}' }, { raw_data: '{"name":"Unknown B"}' }] }));
  const second = await ask('purchases.create', invoice({ invoice_reference: '78', items: [{ ...line, batch_number: 'P-2' }] }));
  await ask('purchases.create', invoice({ purchase_date: 'soon' }));
  await ask('purchases.getById', purchase.id);
  const [item] = await ask('purchases.getItems', purchase.id);
  await ask('purchases.getAll', { supplier_id: supplier.id, payment_status: 'unpaid', has_pending: true, page: 1, limit: 5 });
  await ask('purchases.getAll', { has_pending: false, search: '78' });
  await ask('purchases.getAll', { payment_status_exclude: 'paid', by_due: true });
  await ask('purchases.getAll', { late: true });
  await ask('purchases.getAll');
  const [first, last] = await ask('purchases.getPayments', purchase.id);
  await ask('purchases.updatePaymentSchedule', purchase.id, [{ id: first.id, amount: 25_000, due_date: today }, { id: last.id, amount: 25_000, due_date: addDaysISO(today, 5) }]);
  await ask('purchases.updatePayment', last.id, { due_date: addDaysISO(today, 6) });
  await ask('purchases.markPaymentPaid', first.id, 'bank_transfer', '009', 24_000, 'next');
  await ask('purchases.unmarkPaymentPaid', first.id);
  await ask('purchases.markPaymentPaid', first.id, 'cash');
  await ask('purchases.replaceUnpaidSchedule', purchase.id, [{ amount: 10_000, due_date: today }, { amount: 15_000, due_date: addDaysISO(today, 40) }]);
  await ask('purchases.deletePayment', first.id); // paid
  await ask('purchases.getAgingPayments');
  await ask('purchases.getOverdueSummary');
  await ask('purchases.getUpcomingPayments');
  await ask('purchases.getUpcomingSummary');
  const [pending, junk] = await ask('purchases.getPendingItems', purchase.id);
  await ask('purchases.getAllPendingItems', { supplier_id: supplier.id, search: 'Unknown', page: 1, limit: 1 });
  await ask('purchases.getAllPendingItems');
  await ask('purchases.updatePendingItem', pending.id, '{"name":"Gauze"}', 'found it');
  await ask('purchases.completePendingItem', pending.id, { ...line, product_id: other.id, batch_number: 'P-3' });
  await ask('purchases.deletePendingItem', junk.id);
  await ask('purchases.addItems', second.id, { items: [{ ...line, batch_number: 'P-4', quantity: 1 }] });
  await ask('purchases.updateItem', item.id, { selling_price_parent: 9500 });
  await ask('purchases.update', purchase.id, { notes: 'checked', invoice_reference: '77-A' });
  await ask('purchases.deleteItem', item.id);
  await ask('purchases.matchContext', [product.id, other.id]);
  await ask('purchases.getProductsBySupplier', supplier.id, { stock_status: 'in_stock', min_cost: 100, max_cost: 100_000, include_inactive: true, sort_by: 'name', page: 1, limit: 5 });
  await ask('purchases.getProductsBySupplier', supplier.id);
  await ask('purchases.getSuppliersByProduct', product.id, 1, 5);
  await ask('purchases.getSuppliersByProduct', product.id);
  await ask('purchases.getProductHistory', product.id, { start_date: from, end_date: today, supplier_id: supplier.id, payment_status: 'unpaid', in_stock_only: true, limit: 3 });
  await ask('purchases.getProductHistory', product.id);
  await ask('purchases.merge', purchase.id, [second.id]);
  const third = await ask('purchases.create', invoice({ invoice_reference: '79', items: [{ ...line, batch_number: 'P-5' }] }));
  await ask('purchases.delete', third.id);
  await ask('purchases.delete', third.id, true);
  const [owed] = await ask('suppliers.getOpenInvoices', supplier.id);
  await ask('suppliers.getOpenInvoices', null);
  await ask('suppliers.getDrawers');
  const share = (open: number, amount: number) => [{ id: owed.id, open, amount }];
  const fromDrawer = await ask('suppliers.pay', { invoices: share(owed.open, 1000), taken_from: 'drawer' });
  await ask('suppliers.pay', { invoices: share(owed.open, 1000), taken_from: 'own' }); // somebody was faster
  const byBank = await ask('suppliers.pay', { invoices: share(owed.open - 1000, 700), taken_from: 'bank', bank_name: '12', reference_number: '7654321' });
  await ask('suppliers.getDebts');
  await ask('suppliers.getDuePayments');
  await ask('suppliers.getPayments', supplier.id);
  await ask('suppliers.getPayments', null, 1, 5);
  await ask('suppliers.undoPayment', fromDrawer.id); // the later one first
  await ask('suppliers.undoPayment', byBank.id);
  await ask('purchaseOrders.getById', 1);
  await ask('purchaseOrders.list', { supplier_id: supplier.id, status: 'cancelled', page: 1, limit: 5 });
  await ask('purchaseOrders.list');

  // What is needed
  const { item: needed } = await ask('orderList.add', { product_id: product.id });
  await ask('orderList.add', { product_id: product.id, quantity: 3 });
  const { item: unknown } = await ask('orderList.add', { name: 'Thermometer', quantity: 2, unit_name: 'Piece', source: 'till' });
  await ask('orderList.add', { name: '' });
  await ask('orderList.addMany', [{ product_id: product.id, quantity: 4 }, { product_id: other.id }]);
  await ask('orderList.addMany', []);
  await ask('orderList.getLow');
  await ask('orderList.getToBuy');
  await ask('orderList.getToBuy', 7);
  await ask('orderList.getToBuy', -1);
  await ask('orderList.update', needed.id, { quantity: 5, unit: 'child' });
  await ask('orderList.update', needed.id, { quantity: null });
  await ask('orderList.update', needed.id, { quantity: -1 });
  await ask('orderList.remove', unknown.id);
  await ask('orderList.restore', unknown.id);
  await ask('orderList.getAll');
  await ask('purchases.create', invoice({ invoice_reference: '80', items: [{ ...line, batch_number: 'P-6', needed_id: needed.id, keep_needed: { quantity: 2 } }] }));
  await ask('purchases.matchContext', [product.id], supplier.id);
  await ask('orderList.getArrived', { page: 1, limit: 5 });
  await ask('orderList.getArrived');

  // Counting
  const count = await ask('cycleCounts.create', { name: 'Shelf 1' });
  const started = await ask('cycleCounts.start', count.id, [other.id]);
  await ask('cycleCounts.recordCount', started.items[0].id, 90);
  await ask('cycleCounts.recordCount', started.items[0].id, -1);
  await ask('cycleCounts.recordCount', started.items[0].id, 2, { add: true });
  await ask('cycleCounts.recordCount', started.items[0].id, 3, { known: null });
  await ask('cycleCounts.addProducts', count.id, [other.id, product.id]);
  await ask('cycleCounts.confirmCount', started.items[0].id, 91);
  await ask('cycleCounts.confirmCount', started.items[0].id, 92, { known: '2020-01-01 08:00:00' });
  await ask('cycleCounts.recordCount', started.items[0].id, 3, { at: '2020-01-01 08:00' });
  await ask('cycleCounts.complete', count.id, { adjust: true });
  await ask('cycleCounts.complete', count.id, { applyAdjustments: true, skipUncounted: true }); // as earlier versions asked
  await ask('cycleCounts.complete', count.id);
  await ask('cycleCounts.complete', count.id, { adjust: true, uncounted: 'keep' });
  await ask('cycleCounts.reopen', count.id);
  await ask('cycleCounts.reopen', count.id);
  await ask('cycleCounts.clearCount', started.items[0].id);
  await ask('cycleCounts.complete', count.id, { adjust: true, uncounted: 'keep', leave_out: [started.items[0].id] });
  await ask('cycleCounts.getById', count.id);
  const unwanted = await ask('cycleCounts.create', { name: 'Shelf 2', notes: 'By mistake', product_ids: [] });
  await ask('cycleCounts.cancel', unwanted.id);
  await ask('cycleCounts.getProducts');
  await ask('cycleCounts.getAll');

  // Counting everything, in parts
  await ask('cycleCounts.startDaily', 'Today');
  await ask('settings.set', 'daily_count_products', '1');
  const fewToday = await ask('cycleCounts.startDaily', 'Today');
  await ask('cycleCounts.removeItem', fewToday.items[0].id);
  await ask('cycleCounts.cancel', fewToday.id);
  const plan = { name: 'Full count', order_by: 'name', part_size: 50 };
  await ask('countRounds.create', { ...plan, part_size: 0 });
  const round = await ask('countRounds.create', plan);
  await ask('countRounds.create', plan);
  await ask('countRounds.change', round.id, { ...plan, order_by: 'value' });
  const part = await ask('countRounds.openPart', round.id, null);
  const [entry, ...rest] = part.items;
  await ask('cycleCounts.recordCount', entry.id, 5);
  await ask('cycleCounts.correct', entry.id, 6);
  await ask('cycleCounts.assign', part.id, null);
  await ask('countRounds.openPart', round.id, part.part_id);
  const walk = await ask('countRounds.walk', round.id);
  const [found] = await ask('cycleCounts.addProducts', walk.id, [entry.product_id]);
  await ask('cycleCounts.recordCount', found.id, 2);
  await ask('cycleCounts.addToEarlier', found.id);
  await ask('cycleCounts.addToEarlier', entry.id);
  await ask('cycleCounts.complete', part.id, { adjust: true, uncounted: 'missing' });
  await ask('countRounds.getPart', part.part_id);
  await ask('countRounds.countAgain', part.part_id, true);
  await ask('countRounds.countAgain', part.part_id, false);
  const missing = rest.map((item: any) => item.product_id);
  await ask('countRounds.lookAgain', round.id, missing, true);
  await ask('countRounds.lookAgain', round.id, missing, false);
  await ask('countRounds.setAbsent', round.id, missing, true);
  await ask('countRounds.setAbsent', round.id, missing, false);
  await ask('countRounds.finish', round.id);
  await ask('countRounds.reopen', round.id);
  await ask('countRounds.reopen', round.id);
  await ask('countRounds.finish', round.id);
  await ask('countRounds.getById', round.id);
  await ask('countRounds.getItems', round.id);
  await ask('countRounds.getAll');

  // Reports
  await ask('dashboard.getToday');
  await ask('reports.getProfit', from, today);
  await ask('reports.getProfit', today, from);
  await ask('reports.getDay');
  await ask('reports.getDay', from);
  await ask('reports.deadCapital', 1);
  await ask('reports.deadCapital', 3000);
  await ask('reports.inventoryValuation', { category_id: category.id, search: '0.9%', page: 1, limit: 5 });
  await ask('reports.inventoryValuation');
  await ask('reports.purchaseReport', from, today);
  await ask('reports.purchaseReport', from, today, supplier.id, 'unpaid');
  await ask('reports.stockCheck', 90);
  await ask('reports.stockCheck', 0);
  await ask('reports.stockCheckOf', product.id, 365);
  await ask('reports.stockCheckOf', 987654, 90);
  await ask('reports.stockRecords', product.id, 'sold', 1);
  await ask('reports.stockRecords', product.id, 'bought', 1);
  await ask('reports.stockRecords', product.id, 'nonsense', 1);
  await ask('reports.productMovements', product.id);
  await ask('audit.getAll', { table_name: 'products', record_id: product.id, page: 1, limit: 5 });
  await ask('audit.getAll', { user_id: 1, action: 'CREATE_SALE', start_date: from, end_date: today, search: 'a' });
  await ask('audit.getAll');
  await ask('audit.getProductHistory', product.id);

  // Closing
  await ask('shifts.getExpectedCash', shiftId);
  await ask('shifts.close', shiftId, 1234, 'short');
  await ask('shifts.getReport', shiftId);
  const forgotten = await ask('shifts.open', 0);
  await ask('shifts.forceClose', forgotten.id, 0, 'left open');
  await ask('shifts.getAll', { user_id: 1, status: 'closed', start_date: from, end_date: today, page: 1, limit: 1 });
  await ask('shifts.getAll');
  await ask('shifts.getLastCash');
  await ask('batches.getDeleteInfo', soon.id);
  await ask('batches.bulkDelete', [soon.id, 9999]);
  const twin = await ask('products.create', { name: 'Gauzes', barcode: '777', parent_unit: 'Pack', child_unit: 'Piece', conversion_factor: 4 });
  await ask('batches.create', { product_id: twin.id, batch_number: 'T-1', expiry_date: '2040-06-30', quantity_base: 40, cost_per_parent: 80, selling_price_parent: 100 });
  await ask('products.getLookAlikes');
  await ask('products.getLookAlikes', [product.id, twin.id]);
  await ask('products.markDifferent', other.id, twin.id, true);
  await ask('products.getLookAlikes');
  await ask('products.markDifferent', other.id, twin.id, false);
  await ask('products.merge', twin.id, other.id);
  const merge = await ask('products.merge', twin.id, other.id, { units: 'kept' });
  await ask('products.merge', twin.id, other.id, { units: 'kept' });
  await ask('products.update', other.id, { min_stock_level: 3 });
  await ask('products.findByBarcode', '777');
  await ask('products.getMerges');
  await ask('products.unmerge', merge.id);
  await ask('products.unmerge', merge.id);
  await ask('products.getById', other.id);
  await ask('products.delete', product.id);
  await ask('products.bulkDelete', [imported[1].id ?? 9999, 9998]);

  // Backups
  const backup = await ask('backup.create');
  await ask('products.create', { name: 'After the backup', parent_unit: 'Box', child_unit: 'Piece', conversion_factor: 1 });
  await ask('backup.list');
  await ask('backup.restore', backup.filename);
}

export type Answer = { method: string; args: unknown[]; answer?: unknown; error?: unknown };

/** Sales that look doubled come with the shortest time between them first, which is different every day. */
const byNumber = (pairs: any[]) => [...pairs].sort((a, b) => a.first.id - b.first.id);

/** Two databases can't agree on the time, on file names made from it, or on their size: the server keeps its answers to a LAN client. */
function comparable(value: unknown): unknown {
  const answer = Array.isArray(value) && value[0]?.seconds !== undefined ? byNumber(value) : value;
  return JSON.parse((JSON.stringify(answer) ?? 'null')
    .replace(/\d{4}-\d\d-\d\d[T ]\d\d[:-]\d\d[:-]\d\d([.-]\d+Z?)?/g, 'TIME')
    .replace(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/g, 'NUMBER')
    .replace(/\/tmp\/same-\w+/g, 'FOLDER')
    .replace(/"(size|seconds)":\d+/g, '"$1":"VARIES"'));
}

type Open = (services: ServiceContainer) => { api: PharmaSysApi; close: () => Promise<void> } | Promise<{ api: PharmaSysApi; close: () => Promise<void> }>;

export async function spendWorkday(open: Open): Promise<{ log: Answer[]; offered: string[] }> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'same-'));
  const ctx = await createTestContext(path.join(dir, 'pharmasys.db'));
  const { api, close } = await open(ctx.services);
  const log: Answer[] = [];
  try {
    await workday(async (method, ...args) => {
      const [ns, name] = method.split('.');
      const entry: Answer = { method, args: comparable(args) as unknown[] };
      log.push(entry);
      try {
        const answer = await (api as any)[ns][name](...args);
        entry.answer = comparable(answer);
        return answer;
      } catch (err) {
        const { message, code, statusCode } = err as Error & { code?: string; statusCode?: number };
        entry.error = comparable({ message, code, statusCode });
        return {};
      }
    });
  } catch (err) {
    // A later step had nothing to work with: the last refusals show why.
    throw new Error(`${(err as Error).message}\n${log.filter((a) => a.error).slice(-4).map((a) => JSON.stringify(a)).join('\n')}`);
  } finally {
    await close();
    ctx.destroy();
    fs.rmSync(dir, { recursive: true, force: true });
  }
  return { log, offered: methodsOf(api) };
}

/** The minute can be another one on the second day: "(25/12/2026 10:22)" in a message, and `until` in the report of the day. */
const withoutTime = <T>(answer: T): T => JSON.parse(JSON.stringify(answer)
  .replace(/(\d\d\/\d\d\/\d{4}) \d\d:\d\d/g, '$1').replace(/"until":"\d\d:\d\d"/g, '"until":"now"')) as T;

/** What went differently on the second day. */
export function differences(one: Answer[], other: Answer[]) {
  return one.flatMap((mine, i) => {
    const theirs = other[i];
    try { expect(theirs && withoutTime(theirs)).toEqual(withoutTime(mine)); return []; } catch { return [{ mine, theirs }]; }
  });
}

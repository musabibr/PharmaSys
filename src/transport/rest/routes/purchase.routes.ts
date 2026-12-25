import { Router, type Request } from 'express';
import type { ServiceContainer } from '../../../core/services/index';
import type { ExpensePaymentMethod, PurchaseFilters, SupplierProductFilters } from '../../../core/types/models';
import type { ProductPurchaseHistoryFilters } from '../../../core/repositories/sql/product-purchase-history.repository';
import { requireMicroPerm, requireAnyMicroPerm, requireAdmin } from '../../middleware/auth.middleware';
import { assertProductUnitsAllowed } from '../../../core/common/purchase-permissions';
import { filtersFrom, handle } from '../../middleware/route-helpers';

export function purchaseRoutes(services: ServiceContainer): Router {
  const router = Router();
  /** The page shows the lists to everyone who may enter invoices. */
  const canView = requireAnyMicroPerm(['purchases.view', 'purchases.manage']);
  /** "none" stands for the invoices that name no supplier. */
  const supplierIn = (req: Request) => (req.params.id === 'none' ? null : Number(req.params.id));

  // ─── Suppliers ─────────────────────────────────────────────────────────────

  router.get('/suppliers', canView, handle(async (req, res) => {
    const includeInactive = req.query.includeInactive === 'true';
    res.json({ data: await services.purchase.getSuppliers(includeInactive) });
  }));

  router.get('/suppliers/debts', canView, handle(async (_req, res) => {
    res.json({ data: await services.supplierPayment.getDebts() });
  }));

  router.get('/suppliers/due-payments', canView, handle(async (_req, res) => {
    res.json({ data: await services.supplierPayment.getDuePayments() });
  }));

  router.get('/suppliers/drawers', requireMicroPerm('purchases.pay'), handle(async (req, res) => {
    res.json({ data: await services.supplierPayment.getDrawers(req.user!) });
  }));

  router.post('/suppliers/payments', requireMicroPerm('purchases.pay'), handle(async (req, res) => {
    res.status(201).json({ data: await services.supplierPayment.pay(req.body, req.user!) });
  }));

  router.post('/suppliers/payments/:id/undo', requireMicroPerm('purchases.pay'), handle(async (req, res) => {
    await services.supplierPayment.undo(Number(req.params.id), req.user!);
    res.json({ data: { success: true } });
  }));

  router.get('/suppliers/:id', canView, handle(async (req, res) => {
    res.json({ data: await services.purchase.getSupplierById(Number(req.params.id)) });
  }));

  router.get('/suppliers/:id/open-invoices', canView, handle(async (req, res) => {
    res.json({ data: await services.supplierPayment.getOpenInvoices(supplierIn(req)) });
  }));

  router.get('/suppliers/:id/payments', canView, handle(async (req, res) => {
    const { page, limit } = filtersFrom<{ page?: number; limit?: number }>(req);
    res.json({ data: await services.supplierPayment.getPayments(supplierIn(req), req.user!, page, limit) });
  }));

  // Products purchased from this supplier — smart inventory view
  router.get('/suppliers/:id/products', requireMicroPerm('inventory.products.view'), handle(async (req, res) => {
    res.json({ data: await services.purchase.getProductsBySupplier(Number(req.params.id), filtersFrom<SupplierProductFilters>(req)) });
  }));

  // Reverse lookup: suppliers who have supplied a given product
  router.get('/products/:id/suppliers', requireMicroPerm('inventory.products.view'), handle(async (req, res) => {
    const { page, limit } = filtersFrom<{ page?: number; limit?: number }>(req);
    res.json({ data: await services.purchase.getSuppliersByProduct(Number(req.params.id), page, limit) });
  }));

  router.post('/suppliers', requireMicroPerm('purchases.suppliers.manage'), handle(async (req, res) => {
    res.status(201).json({ data: await services.purchase.createSupplier(req.body, req.user!.id) });
  }));

  router.put('/suppliers/:id', requireMicroPerm('purchases.suppliers.manage'), handle(async (req, res) => {
    res.json({ data: await services.purchase.updateSupplier(Number(req.params.id), req.body, req.user!.id) });
  }));

  router.delete('/suppliers/:id', requireAdmin, handle(async (req, res) => {
    await services.purchase.deleteSupplier(Number(req.params.id), req.user!.id);
    res.json({ data: { success: true } });
  }));

  // ─── Purchases ─────────────────────────────────────────────────────────────

  router.get('/', canView, handle(async (req, res) => {
    res.json({ data: await services.purchase.getAll(filtersFrom<PurchaseFilters>(req)) });
  }));

  router.get('/aging', canView, handle(async (_req, res) => {
    res.json({ data: await services.purchase.getAgingPayments() });
  }));

  router.get('/overdue-summary', canView, handle(async (_req, res) => {
    res.json({ data: await services.purchase.getOverdueSummary() });
  }));

  router.get('/upcoming-payments', canView, handle(async (_req, res) => {
    res.json({ data: await services.purchase.getUpcomingPayments() });
  }));

  router.get('/upcoming-summary', canView, handle(async (_req, res) => {
    res.json({ data: await services.purchase.getUpcomingSummary() });
  }));

  // Global pending-items list. MUST be declared before GET /:id so Express does not
  // match the literal "pending-items" segment as a purchase id.
  router.get('/pending-items', canView, handle(async (req, res) => {
    res.json({ data: await services.purchase.getAllPendingItems(filtersFrom(req)) });
  }));

  router.post('/:id/items', requireMicroPerm('purchases.manage'), handle(async (req, res) => {
    assertProductUnitsAllowed(req.user!, req.body?.items);
    res.status(201).json({
      data: await services.purchase.addItemsToPurchase(
        Number(req.params.id), req.body.items, req.user!.id
      ),
    });
  }));

  router.get('/:id', canView, handle(async (req, res) => {
    res.json({ data: await services.purchase.getById(Number(req.params.id)) });
  }));

  router.get('/:id/items', canView, handle(async (req, res) => {
    res.json({ data: await services.purchase.getItems(Number(req.params.id)) });
  }));

  router.get('/:id/payments', canView, handle(async (req, res) => {
    res.json({ data: await services.purchase.getPayments(Number(req.params.id)) });
  }));

  router.get('/:id/pending-items', canView, handle(async (req, res) => {
    res.json({ data: await services.purchase.getPendingItems(Number(req.params.id)) });
  }));

  router.post('/', requireMicroPerm('purchases.manage'), handle(async (req, res) => {
    assertProductUnitsAllowed(req.user!, req.body?.items);
    res.status(201).json({ data: await services.purchase.createPurchase(req.body, req.user!.id) });
  }));

  // Match step: what each matched product is today (units, stock, prices, last cost).
  router.post('/match-context', requireAnyMicroPerm(['purchases.manage', 'purchases.edit']), handle(async (req, res) => {
    res.json({ data: await services.purchase.getMatchContext(req.body?.product_ids, req.body?.supplier_id) });
  }));

  // "By product": every invoice line for one product.
  router.get('/products/:id/history', canView, handle(async (req, res) => {
    res.json({ data: await services.productPurchaseHistory.getHistory(Number(req.params.id), filtersFrom<ProductPurchaseHistoryFilters>(req)) });
  }));

  router.put('/:id', requireMicroPerm('purchases.edit'), handle(async (req, res) => {
    res.json({ data: await services.purchase.updatePurchase(Number(req.params.id), req.body, req.user!.id) });
  }));

  router.delete('/:id', requireMicroPerm('purchases.delete'), handle(async (req, res) => {
    const force = req.query.force === 'true' && req.user!.role === 'admin';
    res.json({ data: { success: true, ...await services.purchase.deletePurchase(Number(req.params.id), req.user!.id, force) } });
  }));

  // Replace the unpaid installment schedule. Declared before PUT /:id/schedule so the
  // more specific "/schedule/replace" path wins. Matches preload-rest.js client contract.
  router.put('/:id/schedule/replace', requireMicroPerm('purchases.edit'), handle(async (req, res) => {
    res.json({
      data: await services.purchase.replaceUnpaidSchedule(
        Number(req.params.id), req.body.payments, req.user!.id
      ),
    });
  }));

  // Update existing installments. The client (purchases.updatePaymentSchedule) uses PUT,
  // not PATCH — using PATCH here caused this call to hit replaceUnpaidSchedule instead.
  router.put('/:id/schedule', requireMicroPerm('purchases.edit'), handle(async (req, res) => {
    res.json({
      data: await services.purchase.updatePaymentSchedule(
        Number(req.params.id), req.body.payments, req.user!.id
      ),
    });
  }));

  router.post('/payments/:paymentId/pay', requireMicroPerm('purchases.pay'), handle(async (req, res) => {
    const paymentMethod = req.body.payment_method as ExpensePaymentMethod;
    res.json({
      data: await services.purchase.markPaymentPaid(
        Number(req.params.paymentId),
        paymentMethod,
        req.user!.id,
        req.body.reference_number,
        req.body.paid_amount != null ? Number(req.body.paid_amount) : undefined,
        req.body.adjustment_strategy,
      ),
    });
  }));

  router.put('/payments/:paymentId', requireMicroPerm('purchases.edit'), handle(async (req, res) => {
    res.json({ data: await services.purchase.updatePayment(Number(req.params.paymentId), req.body, req.user!.id) });
  }));

  router.post('/payments/:paymentId/unpay', requireMicroPerm('purchases.edit'), handle(async (req, res) => {
    res.json({ data: await services.purchase.unmarkPaymentPaid(Number(req.params.paymentId), req.user!.id) });
  }));

  router.delete('/payments/:paymentId', requireMicroPerm('purchases.edit'), handle(async (req, res) => {
    await services.purchase.deletePayment(Number(req.params.paymentId), req.user!.id);
    res.json({ data: { success: true } });
  }));

  // ─── Item Editing ────────────────────────────────────────────────────────────

  router.put('/items/:itemId', requireMicroPerm('purchases.edit'), handle(async (req, res) => {
    res.json({ data: await services.purchase.updatePurchaseItem(Number(req.params.itemId), req.body, req.user!.id) });
  }));

  router.delete('/items/:itemId', requireMicroPerm('purchases.edit'), handle(async (req, res) => {
    res.json({ data: { success: true, ...await services.purchase.deletePurchaseItem(Number(req.params.itemId), req.user!.id) } });
  }));

  // ─── Pending Items ─────────────────────────────────────────────────────────────

  router.post('/pending-items/:pendingItemId/complete', requireMicroPerm('purchases.manage'), handle(async (req, res) => {
    assertProductUnitsAllowed(req.user!, [req.body]);
    res.json({ data: await services.purchase.completePendingItem(Number(req.params.pendingItemId), req.body, req.user!.id) });
  }));

  router.put('/pending-items/:pendingItemId', requireMicroPerm('purchases.manage'), handle(async (req, res) => {
    res.json({
      data: await services.purchase.updatePendingItem(
        Number(req.params.pendingItemId), req.body.rawData, req.body.notes, req.user!.id
      ),
    });
  }));

  router.delete('/pending-items/:pendingItemId', requireMicroPerm('purchases.manage'), handle(async (req, res) => {
    await services.purchase.deletePendingItem(Number(req.params.pendingItemId), req.user!.id);
    res.json({ data: { success: true } });
  }));

  // ─── Merge Invoices ────────────────────────────────────────────────────────────

  router.post('/:id/merge', requireMicroPerm('purchases.manage'), handle(async (req, res) => {
    res.json({ data: await services.purchase.mergePurchases(Number(req.params.id), req.body.sourceIds, req.user!.id) });
  }));

  return router;
}

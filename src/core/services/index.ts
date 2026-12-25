/**
 * ServiceContainer — wires all services together using dependency injection.
 * All services are lazy-instantiated on first access to avoid circular deps.
 */

import type { Repositories } from '../repositories/sql/index';
import { MigrationRepository } from '../repositories/sql/migration.repository';
import type { EventBus }     from '../events/event-bus';
import { AuditListener }     from '../events/audit.listener';
import { LiveUpdates } from '../events/live-updates';

import { AuthService }        from './auth.service';
import { UserService }        from './user.service';
import { CategoryService }    from './category.service';
import { ProductService }     from './product.service';
import { ProductMergeService } from './product-merge.service';
import { BatchService }       from './batch.service';
import { TransactionService } from './transaction.service';
import { ShiftService }       from './shift.service';
import { ExpenseService }     from './expense.service';
import { CashExchangeService } from './cash-exchange.service';
import { ClockService }            from './clock.service';
import { HeldSaleService }    from './held-sale.service';
import { ReportService }      from './report.service';
import { StockCheckService }  from './stock-check.service';
import { DayService }         from './day.service';
import { DashboardService }   from './dashboard.service';
import { AuditService }       from './audit.service';
import { SettingsService }    from './settings.service';
import { BackupService }      from './backup.service';
import { CopyService }        from './copy.service';
import { PurchaseService }          from './purchase.service';
import { SupplierPaymentService }   from './supplier-payment.service';
import { RecurringExpenseService }  from './recurring-expense.service';
import { OrderListService }         from './order-list.service';
import { CycleCountService }        from './cycle-count.service';
import { CountRoundService }        from './count-round.service';
import { PurchaseOrderService }     from './purchase-order.service';
import { ProductPurchaseHistoryService } from './product-purchase-history.service';
import { SavedRequestService }      from './saved-request.service';
import { DoubledSaleService }       from './doubled-sale.service';

export class ServiceContainer {
  private _auth?:        AuthService;
  private _user?:        UserService;
  private _category?:   CategoryService;
  private _product?:    ProductService;
  private _productMerge?: ProductMergeService;
  private _batch?:      BatchService;
  private _transaction?: TransactionService;
  private _shift?:      ShiftService;
  private _expense?:    ExpenseService;
  private _cashExchange?: CashExchangeService;
  private _clock?: ClockService;
  private _heldSale?:   HeldSaleService;
  private _report?:     ReportService;
  private _stockCheck?: StockCheckService;
  private _dashboard?:  DashboardService;
  private _day?:        DayService;
  private _audit?:      AuditService;
  private _settings?:   SettingsService;
  private _backup?:     BackupService;
  private _copies?:     CopyService;
  private _purchase?:          PurchaseService;
  private _supplierPayment?:   SupplierPaymentService;
  private _recurringExpense?:  RecurringExpenseService;
  private _orderList?:         OrderListService;
  private _cycleCount?:        CycleCountService;
  private _countRound?:        CountRoundService;
  private _purchaseOrder?:     PurchaseOrderService;
  private _productPurchaseHistory?: ProductPurchaseHistoryService;
  private _savedRequest?:      SavedRequestService;
  private _doubledSale?:       DoubledSaleService;

  /** What was changed, for the screens of all computers. */
  readonly live: LiveUpdates;

  constructor(
    private readonly repos: Repositories,
    private readonly bus:   EventBus,
    private readonly dataPath: string
  ) {
    // Wire the audit listener — it subscribes to EventBus and writes audit logs.
    // repos.base is passed so audit writes emitted mid-transaction are
    // deferred until COMMIT instead of racing the transaction's own
    // remaining writes for it (audit finding F3).
    new AuditListener(bus, repos.audit, repos.base);
    this.live = new LiveUpdates(bus, () => repos.base.inTransaction(async () => {}));
  }

  get auth(): AuthService {
    return (this._auth ??= new AuthService(
      this.repos.auth,
      this.repos.user,
      this.bus,
      this.repos.settings,
      this.dataPath
    ));
  }

  get user(): UserService {
    return (this._user ??= new UserService(
      this.repos.user,
      this.bus
    ));
  }

  get category(): CategoryService {
    return (this._category ??= new CategoryService(
      this.repos.category,
      this.bus
    ));
  }

  get product(): ProductService {
    return (this._product ??= new ProductService(
      this.repos.product,
      this.repos.category,
      this.repos.batch,
      this.bus,
      this.batch,
      this.repos.settings
    ));
  }

  get productMerge(): ProductMergeService {
    return (this._productMerge ??= new ProductMergeService(
      this.repos.productMerge,
      this.product,
      this.repos.product,
      this.repos.batch,
      this.repos.cycleCount,
      this.repos.countRound,
      this.bus
    ));
  }

  get batch(): BatchService {
    return (this._batch ??= new BatchService(
      this.repos.batch,
      this.repos.product,
      this.bus,
      this.repos.settings
    ));
  }

  get transaction(): TransactionService {
    return (this._transaction ??= new TransactionService(
      this.repos.transaction,
      this.repos.batch,
      this.repos.shift,
      this.repos.product,
      this.repos.base,
      this.bus,
      this.repos.settings,
      this.repos.audit,
      this.cashExchange,
      this.clock,
      this.product,
    ));
  }

  get clock(): ClockService {
    return (this._clock ??= new ClockService(this.repos.transaction, this.repos.settings, this.bus));
  }

  get shift(): ShiftService {
    return (this._shift ??= new ShiftService(
      this.repos.shift,
      this.bus,
      // A5: lets close/forceClose read expected_cash and write the close as
      // one unit, so a sale committing mid-count can't be excluded from
      // expected_cash while sitting in the drawer.
      this.repos.base
    ));
  }

  get expense(): ExpenseService {
    return (this._expense ??= new ExpenseService(
      this.repos.expense,
      this.repos.shift,
      this.bus,
      this.repos.settings
    ));
  }

  get cashExchange(): CashExchangeService {
    return (this._cashExchange ??= new CashExchangeService(
      this.repos.cashExchange,
      this.repos.shift,
      this.bus,
      this.repos.settings,
    ));
  }

  get heldSale(): HeldSaleService {
    return (this._heldSale ??= new HeldSaleService(
      this.repos.heldSale,
      this.bus
    ));
  }

  get stockCheck(): StockCheckService {
    return (this._stockCheck ??= new StockCheckService(this.repos.stockCheck));
  }

  get report(): ReportService {
    return (this._report ??= new ReportService(
      this.repos.report,
      this.repos.base,
    ));
  }

  get dashboard(): DashboardService {
    return (this._dashboard ??= new DashboardService(
      this.repos.dashboard,
      this.repos.report,
      this.repos.batch,
      this.repos.cycleCount,
      this.repos.settings,
      this.countRound,
      this.supplierPayment,
      this.orderList,
      this.doubledSale,
      this.copies,
      this.day,
      this.repos.shift,
    ));
  }

  get day(): DayService {
    return (this._day ??= new DayService(
      this.repos.day,
      this.repos.dashboard,
      this.repos.report,
      this.supplierPayment,
    ));
  }

  get audit(): AuditService {
    return (this._audit ??= new AuditService(
      this.repos.audit
    ));
  }

  get settings(): SettingsService {
    return (this._settings ??= new SettingsService(
      this.repos.settings,
      this.bus
    ));
  }

  get backup(): BackupService {
    return (this._backup ??= new BackupService(
      this.repos.backup,
      this.bus,
      () => new MigrationRepository(this.repos.base, this.dataPath).initialise(false)
    ));
  }

  get copies(): CopyService {
    return (this._copies ??= new CopyService(this.repos.backup, this.repos.transaction, this.bus, this.dataPath));
  }

  get recurringExpense(): RecurringExpenseService {
    return (this._recurringExpense ??= new RecurringExpenseService(
      this.repos.recurringExpense,
      this.repos.expense,
      this.repos.settings,
      this.bus,
      this.clock,
    ));
  }

  get purchase(): PurchaseService {
    return (this._purchase ??= new PurchaseService(
      this.repos.purchase,
      this.repos.supplier,
      this.repos.base,
      this.bus,
      this.product,
      this.batch,
      { relink: async (purchaseId, poId) => { await this.repos.purchaseOrder.linkPurchase(purchaseId, poId); } },
      this.orderList,
      this.repos.supplierPayment,
    ));
  }

  get supplierPayment(): SupplierPaymentService {
    return (this._supplierPayment ??= new SupplierPaymentService(
      this.repos.supplierPayment,
      this.repos.supplier,
      this.repos.shift,
      this.repos.settings,
      this.purchase,
      this.repos.base,
      this.bus,
    ));
  }

  get purchaseOrder(): PurchaseOrderService {
    return (this._purchaseOrder ??= new PurchaseOrderService(this.repos.purchaseOrder));
  }

  get orderList(): OrderListService {
    return (this._orderList ??= new OrderListService(this.repos.neededItem, this.repos.product, this.repos.settings, this.bus));
  }

  get productPurchaseHistory(): ProductPurchaseHistoryService {
    return (this._productPurchaseHistory ??= new ProductPurchaseHistoryService(this.repos.productPurchaseHistory, this.repos.product));
  }

  get cycleCount(): CycleCountService {
    return (this._cycleCount ??= new CycleCountService(
      this.repos.cycleCount,
      this.repos.countRound,
      this.batch,
      this.repos.settings,
      this.bus
    ));
  }

  get countRound(): CountRoundService {
    return (this._countRound ??= new CountRoundService(this.repos.countRound, this.repos.cycleCount, this.cycleCount, this.bus));
  }

  get doubledSale(): DoubledSaleService {
    return (this._doubledSale ??= new DoubledSaleService(this.repos.doubledSale, this.transaction, this.repos.base));
  }

  get savedRequest(): SavedRequestService {
    return (this._savedRequest ??= new SavedRequestService(this.repos.savedRequest));
  }
}

// Re-export all services for convenience
export {
  AuthService,
  UserService,
  CategoryService,
  ProductService,
  BatchService,
  TransactionService,
  ShiftService,
  ExpenseService,
  CashExchangeService,
  HeldSaleService,
  ReportService,
  DashboardService,
  AuditService,
  SettingsService,
  BackupService,
  PurchaseService,
  RecurringExpenseService,
  OrderListService,
  CycleCountService,
};

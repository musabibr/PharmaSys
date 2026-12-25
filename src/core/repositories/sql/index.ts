/**
 * Repository factory — assembles all repositories around a shared BaseRepository.
 * All repos share the same db connection and can participate in the same transaction.
 */

import { BaseRepository } from './base.repository';
import { AuthRepository }        from './auth.repository';
import { UserRepository }        from './user.repository';
import { CategoryRepository }    from './category.repository';
import { ProductRepository }     from './product.repository';
import { ProductMergeRepository } from './product-merge.repository';
import { BatchRepository }       from './batch.repository';
import { TransactionRepository } from './transaction.repository';
import { ShiftRepository }       from './shift.repository';
import { ExpenseRepository }     from './expense.repository';
import { CashExchangeRepository } from './cash-exchange.repository';
import { HeldSaleRepository }    from './held-sale.repository';
import { ReportRepository }      from './report.repository';
import { StockCheckRepository }  from './stock-check.repository';
import { AuditRepository }       from './audit.repository';
import { SettingsRepository }    from './settings.repository';
import { BackupRepository }      from './backup.repository';
import { SupplierRepository }           from './supplier.repository';
import { SupplierPaymentRepository }    from './supplier-payment.repository';
import { PurchaseRepository }           from './purchase.repository';
import { RecurringExpenseRepository }   from './recurring-expense.repository';
import { NeededItemRepository }         from './needed-item.repository';
import { CycleCountRepository }         from './cycle-count.repository';
import { CountRoundRepository }         from './count-round.repository';
import { PurchaseOrderRepository }      from './purchase-order.repository';
import { ProductPurchaseHistoryRepository } from './product-purchase-history.repository';
import { SavedRequestRepository }       from './saved-request.repository';
import { DoubledSaleRepository }        from './doubled-sale.repository';
import { DashboardRepository }          from './dashboard.repository';
import { DayRepository }                from './day.repository';

export interface Repositories {
  base:        BaseRepository;
  auth:        AuthRepository;
  user:        UserRepository;
  category:    CategoryRepository;
  product:     ProductRepository;
  productMerge: ProductMergeRepository;
  batch:       BatchRepository;
  transaction: TransactionRepository;
  shift:       ShiftRepository;
  expense:     ExpenseRepository;
  cashExchange: CashExchangeRepository;
  heldSale:    HeldSaleRepository;
  report:      ReportRepository;
  stockCheck:  StockCheckRepository;
  audit:       AuditRepository;
  settings:    SettingsRepository;
  backup:      BackupRepository;
  supplier:           SupplierRepository;
  supplierPayment:    SupplierPaymentRepository;
  purchase:           PurchaseRepository;
  recurringExpense:   RecurringExpenseRepository;
  cycleCount:         CycleCountRepository;
  countRound:         CountRoundRepository;
  savedRequest:       SavedRequestRepository;
  doubledSale:        DoubledSaleRepository;
  dashboard:          DashboardRepository;
  day:                DayRepository;
  purchaseOrder:      PurchaseOrderRepository;
  neededItem:         NeededItemRepository;
  productPurchaseHistory: ProductPurchaseHistoryRepository;
}

export function createRepositories(
  dbPath: string,
  dataPath: string,
): Repositories {
  const base     = new BaseRepository(dbPath);
  const settings = new SettingsRepository(base);
  const audit    = new AuditRepository(base);
  const report   = new ReportRepository(base);

  const backup = new BackupRepository(base, dataPath);

  return {
    base,
    auth:        new AuthRepository(base),
    user:        new UserRepository(base),
    category:    new CategoryRepository(base),
    product:     new ProductRepository(base),
    productMerge: new ProductMergeRepository(base),
    batch:       new BatchRepository(base),
    transaction: new TransactionRepository(base),
    shift:       new ShiftRepository(base),
    expense:     new ExpenseRepository(base),
    cashExchange: new CashExchangeRepository(base),
    heldSale:    new HeldSaleRepository(base),
    report,
    stockCheck: new StockCheckRepository(base),
    audit,
    settings,
    backup,
    supplier:         new SupplierRepository(base),
    supplierPayment:  new SupplierPaymentRepository(base),
    purchase:         new PurchaseRepository(base),
    recurringExpense: new RecurringExpenseRepository(base),
    cycleCount:       new CycleCountRepository(base),
    countRound:       new CountRoundRepository(base),
    savedRequest:     new SavedRequestRepository(base),
    doubledSale:      new DoubledSaleRepository(base),
    dashboard:        new DashboardRepository(base),
    day:              new DayRepository(base),
    purchaseOrder:    new PurchaseOrderRepository(base),
    neededItem:       new NeededItemRepository(base),
    productPurchaseHistory: new ProductPurchaseHistoryRepository(base),
  };
}

// Re-export all repository classes
export {
  BaseRepository,
  AuthRepository,
  UserRepository,
  CategoryRepository,
  ProductRepository,
  BatchRepository,
  TransactionRepository,
  ShiftRepository,
  ExpenseRepository,
  CashExchangeRepository,
  HeldSaleRepository,
  ReportRepository,
  AuditRepository,
  SettingsRepository,
  BackupRepository,
  SupplierRepository,
  PurchaseRepository,
  RecurringExpenseRepository,
  CycleCountRepository,
  PurchaseOrderRepository,
  NeededItemRepository,
  ProductPurchaseHistoryRepository,
  SavedRequestRepository,
  DoubledSaleRepository,
  DashboardRepository,
  DayRepository,
};

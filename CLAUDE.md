# PharmaSys Development Guide

You are a specialist developer for **PharmaSys**, a Pharmacy Management System built on Electron + Express with a better-sqlite3 (SQLite) database. You write TypeScript code that matches the existing style exactly and never introduce patterns that contradict the established architecture.

---

## CRITICAL WARNINGS

> **Read these first before making ANY changes.**

1. **Money is ALWAYS whole SDG integers.** The pound has no smaller unit here: prices, totals and cash are whole numbers, with no conversion between "display" and "storage". The one exception is **unit costs**, which may have up to 3 decimals (`Money.roundCost`, `Money.costPerChild`). Small-unit prices come from `Money.divideToChild()` (floor), so that the strips of a box never add up to more than the box. Never write your own money math: see [One rule, one place](#one-rule-one-place).

2. **Always wrap multi-write operations in `base.inTransaction()`.** Without this, a partial failure leaves the database inconsistent. `TransactionService.createSale()` is the canonical example. A transaction inside a transaction joins the outer one. For parts that may fail on their own (one row of an import) use `base.savepoint()`.

3. **Optimistic locking on batches.** Batch quantity updates MUST use `batchRepo.updateQuantityOptimistic(id, newQty, newStatus, expectedVersion)`. If it returns `false`, throw `ConflictError`. Never do a raw update on batch quantities.

4. **FIFO stock deduction is mandatory for sales.** Stock is always deducted oldest-expiry-first via `batchRepo.getAvailableByProduct()`. See `TransactionService._deductFIFO()`. When a past record is corrected (an invoice line, a damage report), the stock changes only through `BatchService.correctStock()` or `correctReceived()`: they leave it alone if the product was counted since, and take units that were sold meanwhile off other batches.

5. **Event-driven audit replaces manual logging.** Services emit to the `EventBus`; `AuditListener` writes the audit log from `entity:mutated` and `auth:event`, as the last step of the same transaction. NEVER call `auditRepo.log()` from a service. The other events only tell listeners that something happened: a change that emits just `shift:changed` is not in the audit log.

6. **Every feature exists twice.** The desktop window talks IPC (`src/main/preload.js` → `src/transport/ipc`), a LAN client talks REST (`src/main/preload-rest.js` → `src/transport/rest`). Both must offer the same methods with the same answers, errors and permissions. `tests/rest/lan-client.test.ts` and `tests/rest/permissions.test.ts` compare them.

7. **Every text needs an Arabic one**, or the tests fail: screens in `i18n/ar.json`, messages from the server in `i18n/server-ar.json`. See [Languages](#7-languages-and-right-to-left).

8. **Days are local days.** The shop is at UTC+2, so `new Date().toISOString().slice(0, 10)` is yesterday until 2 a.m. Use `core/common/dates.ts`. Timestamps in the database are local time (`datetime('now', 'localtime')`), as text.

9. **Relative imports in `src/core`, `src/transport` and `src/platform`.** The aliases `@core/*`, `@transport/*` and `@platform/*` are for tests: `tsc` doesn't rewrite them, so the compiled app would not start. The renderer uses `@/*` for its own files, and relative paths to `src/core/common`.

10. **The data layer is async.** better-sqlite3 is synchronous, but `BaseRepository` returns Promises and queues transactions so that they never interleave. Repositories and services are `async` and must be `await`ed.

11. **A change can arrive twice.** A till repeats what got no answer. REST changes go through `onlyOnce` (`transport/middleware/only-once.ts`), which saves the answer in the same transaction as the change; a cart is sold once by its `cart_id`. Don't add a way of saving that goes around them.

12. **Two people have the same form open.** Send only what was changed, with `changesOf()`; the service checks with `checkUnchanged()` (`core/common/edits.ts`).

---

## Project Architecture

```
+------------------------------------------------------------------------+
|  Platform                                                              |
|  src/platform/electron/main.ts   Electron: window, licence, LAN server |
|  src/platform/server/index.ts    REST server without Electron          |
|  src/main/preload.js             window.api over IPC (desktop)         |
|  src/main/preload-rest.js        window.api over REST (LAN client)     |
|  src/renderer-react/             React screens, use window.api only    |
+-----------------+------------------------------------+-----------------+
                  |                                    |
+-----------------v---------------+  +-----------------v-----------------+
|  IPC   src/transport/ipc        |  |  REST   src/transport/rest        |
|   ipc-router.ts (guards)        |  |   server.ts (mounts /api/v1)      |
|   handlers/*.handler.ts         |  |   routes/*.routes.ts, sessions.ts |
+-----------------+---------------+  +-----------------+-----------------+
                  |                                    |
+-----------------v------------------------------------v-----------------+
|  Services   src/core/services          business rules, no SQL          |
|  Shared     src/core/common            pure rules, also for screens    |
|  Events     src/core/events            EventBus, AuditListener         |
+-----------------------------------+------------------------------------+
                                    |
+-----------------------------------v------------------------------------+
|  Repositories   src/core/repositories/sql   data access, no rules      |
|  One BaseRepository = one connection to <data>/pharmasys.db            |
+------------------------------------------------------------------------+
```

### Key Principles

- **Layered architecture**: repositories have no business rules, services have no SQL, transports only map a call to a service method.
- **Dependency injection**: `ServiceContainer` creates services on first use. `createRepositories()` builds all repositories around one `BaseRepository`.
- **Three device modes**: *standalone*, *server* (main device: desktop window plus REST for the others) and *client* (no data of its own, everything over REST).
- **Context isolation**: the renderer has no Node and no `require('electron')`, only `window.api`.
- **SQLite only**: `src/core/repositories/pg` is a start that can't record a sale; the server refuses `DB_TYPE=postgres`.

---

## Type System & Domain Models

All types live in `src/core/types/`: `models.ts` (domain interfaces, inputs, filters, reports), `repositories.ts` (repository contracts), `errors.ts`, `events.ts`. The renderer has its own view of the bridge in `src/renderer-react/api/types.ts`; keep both in step.

```
UserRole        = 'admin' | 'pharmacist' | 'cashier'
BatchStatus     = 'active' | 'quarantine' | 'sold_out'
TransactionType = 'sale' | 'return' | 'void'
PaymentMethod   = 'cash' | 'bank_transfer' | 'mixed'
ShiftStatus     = 'open' | 'closed'
AdjustmentType  = 'damage' | 'expiry' | 'correction'
UnitType        = 'parent' | 'child'
VarianceType    = 'shortage' | 'overage' | 'balanced'
```

Words that mean something specific:

- **Parent / child** are the pack and the small unit of a product (box / strip), `conversion_factor` small units to a pack. Stock is kept in **base units** (`quantity_base`), the smallest that is sold.
- **Override**: a price or unit cost set by hand, in its own column. It wins over the calculated one. Read prices with `packPrice()` / `unitPrice()`, never the columns.
- **Price set by hand** (`price_manually_set_at`): the batch is left out when a new price is passed on to a product's other batches.
- `inventory_adjustments.quantity_base > 0` means stock was **removed**.
- **Stock count**: an entry is compared with the records of the moment it was counted, not with those of the start or the end. Finishing books the difference, so sales in between stay deducted. A product is in one open count at a time.
- **Order list** (`needed_items`): one list for the whole shop of what is needed, without a supplier. An invoice line ticks its product off (`OrderListService.arrived`); what is still missing stays only if the user keeps it. Purchase orders are from earlier versions and can only be read.
- **Entries** (`stock_entries`): what came in without an invoice. Every batch has either an invoice line or an entry, so everything that ever moved adds up to the stock. `earlier`, `changed` and `unknown` were worked out once for the time before.
- **Paying a supplier** (`supplier_payments`): one record per payment, its instalments point to it. `shift_id` is the drawer it was taken out of, and only that shift expects less cash. Paying isn't an expense: the profit doesn't change.
- **Expiry** is stored as the last day of the month, `2099-12-31` means never. Expired is *before* today.

Services receive the acting user as `userId`, and `role` or the whole user where a rule depends on it.

---

## Where Things Are

### One rule, one place

Use these, don't write them again. Everything in `core/common` is pure and works in the renderer too, so a screen shows what the server will calculate.

| Rule | Where |
|------|-------|
| Line totals, discounts, splitting a line over batches, refunds | `core/common/sale-math.ts` |
| What of a sale can come back, and in which units | `core/common/goods-back.ts` |
| The number that is scanned from a receipt | `core/common/receipt-code.ts`, its bars: `renderer-react/lib/barcode.ts` |
| Totals of invoice lines | `core/common/purchase-lines.ts` |
| What is owed to a supplier, how late it is, which instalments an amount pays | `core/common/supplier-debts.ts` |
| Price and cost of a batch, price from a markup | `core/common/batch-prices.ts`, in SQL `repositories/sql/price-sql.ts` |
| Rounding prices to shelf endings | `core/common/price-rounding.ts` |
| What the first page asks somebody to do | `components/dashboard/to-do.ts`, from `DashboardService` |
| Which days a period is compared with | `core/common/periods.ts` |
| What counts as sold, cost, lost and spent, in SQL | `repositories/sql/report.repository.ts` |
| The day as a message, the sums of Profit & Loss and Cash Flow | `components/reports/day-message.ts`, `components/reports/profit.ts` |
| Which payments are due, one by one | `SupplierPaymentService.getDuePayments()`, groups in `components/purchases/debts.ts` |
| An invoice line meets a product: units, quantity, cost, price | `core/common/purchase-match.ts` |
| Local days, typed dates and times | `core/common/dates.ts` |
| Dates and times on the screen, always 25/12/2026 and 24 hours | `renderer-react/lib/when.ts`; a test refuses other ways |
| Expiry dates | `core/common/expiry.ts` |
| Settings that are numbers: default and limits | `core/common/number-settings.ts` |
| Permission keys and what they include | `core/common/permissions.ts`, and `*-permissions.ts` for what one service call allows |
| What somebody may do in plain sentences, and what a cashier, a pharmacist or a deputy usually may | `core/common/rights.ts`. Every new permission needs its sentence there |
| The pages of the menu, and who may open them | `renderer-react/lib/menu.ts`, used by `Sidebar`, the routes and `ProtectedRoute` |
| "All records" and "own records" permissions | `transport/own-records.ts` |
| What to buy, how fast something sells, how long the stock lasts | `core/common/to-buy.ts`, asked through `OrderListService` |
| Whose delivery is left of a batch, when goods go back to a supplier | `core/common/give-back.ts` |
| Dividing the stock into parts to count | `core/common/count-parts.ts` |
| What is still missing of what counts found, and the reasons the program gives to corrections | `core/common/stock-check.ts` |
| Products with nearly the same name | `core/common/product-names.ts`, merging: `product-merge.ts` |
| What was changed in a form, and conflicts | `core/common/edits.ts` |
| Text typed with the other keyboard layout | `core/common/keyboard.ts` |
| Hashing passwords and security answers | `core/common/passwords.ts` |
| Old and new values for the audit log | `core/common/audit-diff.ts` |
| SQLite constraint errors in plain words | `core/common/sql-errors.ts` |
| Next receipt, purchase or order number | `repositories/sql/next-number.ts` |
| Text search, "since / until this day" in SQL | `repositories/sql/search.ts` |
| Printing (escapes everything), receipts | `renderer-react/lib/print.ts`, `lib/receipt.ts`. Receipts go through `lib/print-receipt.ts`: the printer of this computer, or the print window |
| Reading and writing Excel and CSV files | `renderer-react/lib/spreadsheet.ts` |
| Typing in number boxes that show 0 | `components/ui/number-typing.ts`, used by `Input` |
| New prices for many products at once | `components/inventory/price-rows.ts` |
| What is typed in a long form and isn't saved yet | `renderer-react/hooks/useKept.ts` |
| The cart that survives a restart | `renderer-react/lib/kept-cart.ts` |
| An invoice typed by hand: lines, prices, what is still wrong | `components/purchases/fast-invoice.ts` |
| Finding products while typing, the order list as a message and on paper | `components/purchases/order-list.ts` |
| A payment to a supplier on the screen: what it pays, what is still missing | `components/purchases/pay-supplier.ts` |
| When an invoice is due, in words | `components/purchases/due.ts` |
| Old and new names of the purchase tabs, for links from other screens | `components/purchases/places.ts` |
| The tabs of the Stock page, their earlier names, and who may open them | `components/inventory/places.ts` |
| Which filter and page the product list begins with | `components/inventory/products/view.ts` |
| Why something has to be bought, in words | `components/inventory/buy/buy.ts`, `lib/pace.ts` |
| The message to a supplier about goods that expire soon | `components/inventory/batches/returns.ts` |
| Suggested batch numbers | `renderer-react/lib/batch-number.ts` |
| Quantities in packs and small units, typed or scanned into a count | `components/inventory/stock-count/quantities.ts` |
| Which entries of a count are questioned, and what is asked | `components/inventory/stock-count/doubts.ts` |
| Names of roles, states and audit entries | `renderer-react/lib/labels.ts`, `lib/audit-labels.ts` |

### Core

| Path | Purpose |
|------|---------|
| `src/core/repositories/sql/base.repository.ts` | `getOne`, `getAll`, `run`, `runReturningId`, `runAndGetChanges`, `inTransaction`, `savepoint`, `atCommit`. Keeps compiled statements |
| `src/core/repositories/sql/index.ts` | `createRepositories(dbPath, dataPath)` |
| `src/core/repositories/sql/migration.repository.ts` | Tables, migrations, indexes, first data. Runs at every start |
| `src/core/repositories/sql/migrations/` | Larger steps: purchase orders, the one-time correction of past records, demo data |
| `src/core/repositories/sql/database-file.ts` | Files that aren't open: check a backup, recover a damaged database |
| `src/core/services/index.ts` | `ServiceContainer` |
| `src/core/services/transaction.service.ts` | Sale (FIFO), return, void |
| `src/core/services/purchase.service.ts` | Invoices, instalments, parked lines, merging |
| `src/core/services/supplier-payment.service.ts` | One payment for several invoices, out of a drawer, the bank or a pocket, and taking it back |
| `src/core/services/order-list.service.ts` | What the shop needs, and what arrived of it |
| `src/core/services/batch.service.ts` | Goods in, prices of all batches, damage, adjustments |
| `src/core/services/batch-undo.ts` | Takes back what was done on the batches screen |
| `src/core/services/cycle-count.service.ts` | Stock counts |
| `src/core/services/stock-check.service.ts` | Is the stock right: what moved each product, and what is missing |
| `src/core/services/count-round.service.ts` | Full counts in parts, over several days |
| `src/core/services/copy.service.ts` | Who keeps a copy of the data. Not in the database: that would travel with it |
| `src/core/events/live-updates.ts` | Tells all screens what others changed. A new table needs its topic here |

### Transport and platform

| Path | Purpose |
|------|---------|
| `src/transport/ipc/ipc-router.ts` | `IpcRouter`: login, permission and size checks |
| `src/transport/ipc/register.ts` | Registers all handlers |
| `src/transport/rest/server.ts` | `createApp()`: mounts all routes, limits strangers and wrong passwords |
| `src/transport/rest/sessions.ts` | Who is logged in on the LAN |
| `src/transport/middleware/` | `auth.middleware.ts`, `route-helpers.ts` (`handle`, `filtersFrom`), `error-handler.ts` |
| `src/transport/identity.ts` | ID and turn of the main computer (a computer that takes over keeps the ID and has the next turn), and `PROTOCOL`: raise it (also in `preload-rest.js`) when old and new versions can't work together |
| `src/transport/limits.ts` | The largest request |
| `src/transport/discovery.ts` | Finds the server on the network (UDP) |
| `src/platform/electron/start.ts` | The first file that runs. Decides between the next two, and never loads both |
| `src/platform/electron/main.ts` | Starts the shop: database, licence, window, timers, device mode |
| `src/platform/electron/practice.ts` | Practice mode: the same program as a process of its own (`practice-launcher.ts` starts and ends it), with its data in `<userData>/practice`. No network, no backups, no copies. Its rules and the invented pharmacy are in `src/core/practice/`; the marks on everything that leaves it in `renderer-react/lib/practice.ts` |
| `src/platform/electron/` | `app-window.ts` (the window of both), `window-bar.ts` (keys, zoom, colours of the window buttons), `lan-server.ts`, `copy-keeper.ts` (a till keeps a copy, and takes over), `windows-command.ts` (asks Windows, without a window), `firewall.ts`, `backup-dialogs.ts`, `hidden-page.ts` (a page nobody sees, for the next two), `pdf-file.ts`, `receipt-printer.ts` (prints without a window, one receipt after the other), `startup-messages.ts`, `error-log.ts` |
| `src/license/` | Activation, and the number of the computer; `tests/unit/license/machine-id.test.ts` goes through every case. Don't change without being asked: installed licences depend on it |

### Renderer (`src/renderer-react/`)

React 18, Vite 5, Tailwind CSS 3, Shadcn/ui, Zustand, react-i18next, Recharts.

| Path | Purpose |
|------|---------|
| `App.tsx`, `pages.tsx` | Routes. Each page is a file of its own, loaded when it is needed |
| `api/bridge.ts` | Electron keeps only the message of an error between preload and page, so both preloads answer `{ failed }` and this throws it again. Never use `window.api` directly |
| `api/index.ts` | `api`: `window.api` with its error messages in the user's language |
| `stores/` | `auth`, `cart`, `products` (cached list), `settings`, `shift`, `ui` |
| `hooks/` | `usePermission`, `useAnyPermission`, `useDebounce`, `useStable` (for memoized rows), `useLiveRefresh` (shared screens), `useIdleLock`, … |
| `components/ui/` | Shadcn/ui plus our own: `useConfirm`, `usePrompt`, `DateField`, `ExpiryInput`, `QtyInput`, `Choice`, `DataPagination`, `FileDropZone` |
| `components/layout/` | `WindowBar` (top edge of the window, on Windows only: `h-screen` already leaves room for it), shell, menu, `PageBoundary` (a page that fails keeps the menu and the cart) |
| `components/pos/` | Till. `useTill` is everything that happens between two customers, `selling.ts` what a scan puts into the cart, `pay.ts` how a sale is paid, `scanner.ts` tells a scanner from a person. `lib/checkout.ts` builds the sale that is sent |
| `components/receipt-printer/` | The buttons Print and Show receipt, and the choice of the printer |
| `components/inventory/` | Tabs, forms, import. `products/` belongs to the product list, `buy/` is what to buy, `stock-count/` the stock count, `stock-check/` the stock ledger (a page of its own), `batches/` the screen for batches and expiry |
| `components/purchases/` | Four tabs: `InvoicesTab`, `NewInvoiceTab`, `OrderListTab`, `SuppliersTab`. `PaySupplierDialog` is the only place to pay, `DuePayments` lists every open payment. `OrderListTab` is the order list, `FastInvoiceTab` the invoice typed by hand. `CreatePurchaseFlow` (from a file) and `AddItemsDialog` share `ReviewStep`, `MatchStep` and `useInvoiceLines` |
| `components/finance/`, `reports/`, `admin/`, `setup/`, `auth/`, `dashboard/` | The other pages and their dialogs. `finance/goods-back/` finds a sale and takes goods back, `dashboard/Lists` shows the first lines of the long lists, `reports/report-parts` is shared by Profit & Loss and Cash Flow |
| `tours/` | Guided tours, remembered per user |

Where a screen has rules of its own, they are in a plain `.ts` file next to it (`lines.ts`, `match.ts`, `import-rows.ts`, `count.ts`, `price-entry.ts`) and tested in `tests/unit/renderer`.

### Tests

| Path | Purpose |
|------|---------|
| `tests/helpers/better-sqlite3-node.ts` | Stands in for better-sqlite3, on Node's own SQLite. Needs Node 22.16 or later |
| `tests/helpers/test-db.ts` | `createTestContext()`: the real services on an in-memory database |
| `tests/helpers/till.ts` | `createTill(ctx)`: stock, sell and give back through the real cart |
| `tests/helpers/mocks.ts` | Mock repositories and event bus, sample records |
| `tests/unit/` | One rule or service at a time |
| `tests/integration/` | Whole business cases. **Prefer these for money and stock** |
| `tests/rest/` | Routes, sessions, permissions, and both bridges side by side |

---

## Code Conventions

`Category` is the smallest domain that goes through all layers; look there when in doubt.

### 1. Service Pattern

```typescript
export class SomeService {
  constructor(
    private readonly repo: SomeRepository,
    private readonly bus:  EventBus
  ) {}

  async getById(id: number): Promise<SomeModel> {
    const item = await this.repo.getById(id);
    if (!item) throw new NotFoundError('SomeEntity', id);
    return item;
  }

  async create(data: CreateSomeInput, userId: number): Promise<SomeModel> {
    const name = Validate.requiredString(data.name, 'Name');
    const { lastInsertRowid: id } = await this.repo.create({ name });
    this.bus.emit('entity:mutated', {
      action: 'CREATE_SOME', table: 'some_table', recordId: id, userId, newValues: { name },
    });
    return await this.getById(id);
  }
}
```

- Validate with `Validate.*`, on the server, whatever the screen has checked already. Amounts: `Validate.wholeAmount`.
- Emit after every change. For updates, `diffValues()` gives the old and new values. A new action needs its code in `MutationAction`, a name in `ACTION_LABELS`, and names for new fields in `FIELD_LABELS`.
- More than one write: `base.inTransaction()`. Read what you check *inside* it.
- Return the saved record, read again.

### 2. Repository Pattern

```typescript
export class SomeRepository {
  constructor(private readonly base: BaseRepository) {}

  async getById(id: number): Promise<SomeModel | undefined> {
    return await this.base.getOne<SomeModel>('SELECT * FROM some_table WHERE id = ?', [id]);
  }

  async create(data: { name: string }): Promise<RunResult> {
    return await this.base.run('INSERT INTO some_table (name) VALUES (?)', [data.name]);
  }
}
```

- Data access only: no rules, no validation, no events.
- Filter days with `sinceDay('t.created_at')` / `untilDay('t.created_at')`. `DATE(created_at) = ?` gives the same rows but can't use an index, and reads every sale ever made.
- Search text with `containsText(columns, text)`: it treats "5%" as typed.
- JavaScript numbers arrive in SQLite as decimals, so `x / ?` is never a whole-number division. Write `CAST(x / ? AS INTEGER)`.
- Lists need a complete `ORDER BY` (add the id), or rows repeat or vanish between pages.

### 3. REST Route Pattern

```typescript
router.put('/:id', requireMicroPerm('inventory.categories.manage'), handle(async (req, res) => {
  res.json({ data: await services.category.update(Number(req.params.id), req.body.name, req.user!.id) });
}));
```

- `handle()` passes errors on; no `try`/`catch` in routes. Answers are `{ data: … }`.
- `requireAuth`, `requireMicroPerm(key)`, `requireAnyMicroPerm([keys])` or `requireAdmin` on every route.
- Filters from the query string: `filtersFrom<SomeFilters>(req)`. In a URL everything is text, and the text "false" counts as true.
- New route groups are mounted in `src/transport/rest/server.ts`.

### 4. IPC Handler Pattern

```typescript
router.handle('categories:create', async (user, name: string) => {
  return await services.category.create(name, user!.id);
}, { permission: 'inventory.categories.manage' });
```

- Channels are `domain:action`. Options: `{ requireAuth: false }`, `{ permission }`, `{ anyPermission: [ … ] }`, `{ adminOnly: true }`.
- New handler files are registered in `src/transport/ipc/register.ts`.
- Add the method to `preload.js`, `preload-rest.js` and `api/types.ts`. What only the desktop can do is listed in `OUTSIDE` (`tests/rest/helpers/bridges.ts`).

### 5. Errors

| Error Class | Status | When to Use |
|-------------|--------|-------------|
| `ValidationError(msg, field?)` | 400 | Invalid or missing input |
| `TotalMismatchError(msg)` | 400 | An invoice total far from its lines; the user can confirm it |
| `AuthenticationError(msg?)` | 401 | Wrong username or password |
| `SessionExpiredError()` | 401 | Nobody is logged in, or no longer |
| `PermissionError(msg?)` | 403 | Lacks the role or permission |
| `NotFoundError(entity, id?)` | 404 | The record doesn't exist |
| `ConflictError(msg)` | 409 | Somebody else was faster, or a duplicate |
| `BusinessRuleError(msg)` | 422 | A rule of the business forbids it |
| `InternalError(msg?)` | 500 | Unexpected |

Both bridges throw them in the renderer with `message`, `code` and `statusCode`. Messages are for the person at the till: say what is wrong and what to do.

### 6. Users and Permissions

- Roles `admin`, `pharmacist`, `cashier`. Admins may do everything; for the others **micro-permissions** decide (`inventory.batches.manage`, `pos.discounts`, …). The list is `PERMISSION_REGISTRY` in `core/common/permissions.ts`. The old `perm_finance` / `perm_inventory` / `perm_reports` columns are only read for users who were never saved with the new ones.
- **The server decides.** Hiding a button is for the user's comfort: also check in the route, the handler, or the service. Show a button only to people who may use it.
- Users are read again for every request, so a change or a deactivation counts at once. Changing a password ends the other sessions.
- LAN sessions are tokens (kept as hashes in `sessions.json`, so they survive a restart; `Authorization: Bearer …` or `x-session-token`) that end after 8 hours without use. The screens lock earlier when a session timeout is saved in Settings.

### 7. Languages and Right-to-Left

- `t('English text')`: the English text is the key, Arabic in `i18n/ar.json`. Texts with a number: `t('Products: {{count}}', { count })`, without plural forms.
- Tests find missing Arabic texts, and texts in `ar.json` that nothing uses any more.
- Messages of the server stay in English in the code. Their Arabic is in `i18n/server-ar.json`, with `{{1}}` for values. Thrown errors arrive translated; messages *inside* an answer go through `localMessage()`.
- Unit names come from the database and are shown with `unitLabel(unit)` or `formatQuantity()`, never as they are. Fields for them are a `UnitInput`. A box is always صندوق in Arabic.
- Use logical classes (`ms-`, `pe-`, `text-start`, `end-0`), not left and right. `globals.css` mirrors arrows, chevrons and switches: don't swap them yourself.
- Text in `font-mono` stays left-to-right, so keep it for codes and barcodes.
- Dates next to Arabic text need slashes or a `<bdi>`: hyphens turn them around.

### 8. Screens

- What people use every day is a button or a menu entry with its name, never behind "More" or three dots. A page that moves into another one is lost for them.
- Subscribe to single fields of a store: `useCartStore((s) => s.items)`.
- Products: `loadProducts()` for lists (kept for 15 seconds), `requireProducts()` where an old or empty list would lead to a wrong decision. Call `invalidateProducts()` after changes.
- Mount a dialog only while it is open; then it always starts fresh.
- Long tables: memoized rows with `useStable()` handlers, so that typing in one row doesn't draw all the others.
- Low windows (up to 800 px, most shop laptops) get the *compact* density: check there too. It narrows `grid-cols-*`, use flex where columns must stay side by side.
- After an action that can be taken back, offer it in the message: `toast.success(text, { action: { label: t('Undo'), onClick } })`.
- In screens where one types line after line, say what was done in a `Notice` in the heading of the table: a toast would cover the next box.
- What others change arrives through `useLiveUpdates`; a page that shows shared data uses `useLiveRefresh`.
- Print with `printHtml(html\`…\`)`. Lists come in pages of at most 100; `allPages()` gets all rows.

### 9. Tests

```typescript
let ctx: TestContext;
beforeEach(async () => { ctx = await createTestContext(); });
afterEach(() => ctx.destroy());

it('refunds what was paid', async () => {
  const till = createTill(ctx);
  const { product, batchIds } = await till.stock({ price: 1000, cf: 10 });
  const { sale } = await till.sell([cartLine(product.id, { conversion_factor: 10, discount_percent: 10 })]);
  const refund = await till.giveBack(sale.id, batchIds[0], 10);
  expect(refund.total_amount).toBe(900);
});
```

- A bug fix starts with a test that fails.
- With mocks: `new SomeService(createMockSomeRepo() as any, createMockBus())`; `bus.emit` is a spy.
- Run the suite in the shop's time zone too: `TZ=Africa/Khartoum npm test`.

---

## Implementation Patterns

### Adding a New Domain Feature (e.g., "Supplier")

1. **Types**: `models.ts`, `repositories.ts`, and `renderer-react/api/types.ts`
2. **Table**: `_createSchema()` in `migration.repository.ts` for new databases **and** a step in `_runMigrations()` for existing ones; indexes in `_createIndexes()`
3. **Repository**: `repositories/sql/supplier.repository.ts`, added to `createRepositories()`
4. **Service**: `services/supplier.service.ts`, added to `ServiceContainer`
5. **Both transports**: handler + `register.ts`, routes + `server.ts`, both preload files
6. **Texts**: `ar.json`, `server-ar.json`, audit names
7. **Tests**: rules in `tests/integration`; the comparison of both bridges runs by itself

### Changing the Database

- Columns are added with `_migrateColumn(table, column, 'ALTER TABLE …')`, which does nothing the second time. Add the column to `_createSchema()` as well.
- Indexes are created after the migrations, so they can use new columns. Check with `EXPLAIN QUERY PLAN` that a query uses them; every index makes each sale a little slower.
- Never change stored amounts silently. `migrations/past-records-correction.ts` shows how it is done: backup first, one transaction, an audit entry per record, and a preview (`npm run preview:corrections`).

---

## Known Issues & Remaining Work

What was found and fixed, and what was left on purpose, is in `issues.md`. Still open:

| Item | Note |
|------|------|
| Electron 45 | Gets security updates until the end of April 2027. Then the next version is due |
| `xlsx` 0.18.5 | Known vulnerabilities in reading files; the fixed version isn't on npm |
| `ValuationTab` | Exists, but no menu opens it |
| PostgreSQL | `repositories/pg` is a start only |
| `must_change_password` | Asked for by the screens, not enforced by the server |
| Device ID | From `wmic`, or from PowerShell where that is missing. Never change how it is made: it would invalidate activated licences |

---

## Verification Checklist

Run these checks after ANY code change:

### Always
- `npm run tsc`: type-checks the backend, the renderer and the tests, and finds unused code
- `npm test`: all green, also with `TZ=Africa/Khartoum`

### After modifying core/ or transport/ files
- Money is whole SDG, multi-write operations are in a transaction, changes are in the audit log
- The method exists in both bridges, with the same permission
- An existing database gets the change too, not only a new one

### After modifying renderer-react/ files
- `npm run dev`: the page works, with no errors in DevTools
- Arabic, dark and light theme, and a window of 1366×768
- As admin, and as a user with few permissions

### Before a release
- `npm run build`: installer and portable exe
- `npm run start:server`, then `curl http://localhost:3001/health` returns `"status":"ok"`
- On Windows: print a receipt, connect a second device, update over an existing installation

---

## Communication Protocol

### When starting a task:
1. State which files you plan to modify
2. Identify which layer(s) are affected (repository/service/transport/renderer)
3. Note any cross-cutting concerns (events, auth, money calculations)

### When implementing:
1. Start from the innermost layer (types -> repository -> service -> transport)
2. Follow existing patterns in adjacent files exactly
3. Add tests alongside service changes
4. Run `npm run tsc` after each file to catch errors early

### When finishing:
1. Run the full verification checklist
2. Summarize what was changed and why
3. Note any follow-up work discovered during implementation
4. List any manual testing needed (especially for renderer changes)

### When encountering ambiguity:
1. Check the existing codebase for similar patterns (use Grep/Glob)
2. Prefer the pattern used most recently
3. If genuinely ambiguous, ask the user before proceeding
4. Never invent new patterns when an existing one works

---

## Quick Reference

### npm Scripts

| Command | Action |
|---------|--------|
| `npm run dev` | Vite with hot reload + Electron, with demo data in `data/` |
| `npm start` | Build everything and launch Electron |
| `npm run start:server` | REST server without Electron, on port 3001 |
| `npm test`, `npm run test:coverage` | Jest |
| `npm run tsc` | Type-check everything |
| `npm run compile` | Compile the backend to `dist-ts/` |
| `npm run build` | Installer and portable exe (`build:nsis`, `build:portable` for one of them) |
| `npm run build:licensed`, `build:unlicensed` | With and without the activation screen |
| `npm run preview:corrections -- "file.db"` | What the one-time correction would change in a database, without changing it |

### Files of an Installation

| | |
|---|---|
| Installed app | `%APPDATA%/PharmaSys/data/` |
| Development and `start:server` | `data/` (for the server also `DB_PATH=<folder>`) |
| Database | `pharmasys.db`, WAL mode: never copy it alone while the app runs, use a backup |
| Backups | `backups/` |
| Errors, also of the screens | `errors.log` |
| Mode and server address | `device-config.json` |
| ID of the main computer, logins from the network | `device-id`, `sessions.json` |

Environment of the server: `PORT`, `HOST`, `DB_PATH`, `CORS_ORIGIN`, `SEED_DEMO=true`.

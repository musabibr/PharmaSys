import type { TourDefinition } from './types';

export const TOURS: TourDefinition[] = [
  // ─── 1. Welcome Tour ──────────────────────────────────────────────────────
  {
    id: 'welcome',
    name: 'Welcome',
    description: 'Get to know the basics of PharmaSys',
    route: '/',
    steps: [
      {
        id: 'welcome-intro',
        title: 'Welcome to PharmaSys!',
        text: 'This quick tour will show you the main areas of the system. You can access these tours anytime from the help menu.',
      },
      {
        id: 'welcome-sidebar',
        target: '[data-tour="sidebar"]',
        title: 'Menu',
        text: 'Every page has its name here. You see only those that you may open.',
        position: 'right',
      },
      {
        id: 'welcome-theme',
        target: '[data-tour="header-theme"]',
        title: 'Theme Toggle',
        text: 'Switch between light and dark mode to suit your preference.',
        position: 'bottom',
      },
      {
        id: 'welcome-user',
        target: '[data-tour="header-user"]',
        title: 'Your Account',
        text: 'Access your profile, change your password, or log out from here.',
        position: 'bottom',
      },
      {
        id: 'welcome-help',
        target: '[data-tour="header-help"]',
        title: 'Guided Tours',
        text: 'Come back here anytime to replay tours or explore new features!',
        position: 'bottom',
      },
    ],
  },

  // ─── 2. Dashboard Tour ────────────────────────────────────────────────────
  {
    id: 'dashboard',
    name: 'Home',
    description: 'See what to do today, and how the day goes',
    route: '/',
    steps: [
      {
        id: 'home-todo',
        target: '[data-tour="home-todo"]',
        title: 'What to do today',
        text: 'Only what needs somebody, the most important first: expired goods, suppliers to pay, a drawer that did not match. The button leads there, and what is done is gone.',
        position: 'top',
      },
      {
        id: 'home-figures',
        target: '[data-tour="home-figures"]',
        title: 'How the shop is doing',
        text: 'Click on a number to see what is behind it.',
        position: 'bottom',
      },
      {
        id: 'home-lists',
        target: '[data-tour="home-lists"]',
        title: 'Expiry, buying and payments',
        text: 'What expires soon, what has to be bought and whom to pay next. View all opens the whole list.',
        position: 'top',
      },
    ],
  },

  // ─── 3. POS Tour ──────────────────────────────────────────────────────────
  {
    id: 'pos',
    name: 'Till',
    description: 'Learn how to make sales and manage the cart',
    route: '/pos',
    steps: [
      {
        id: 'pos-search',
        target: '[data-tour="pos-search"]',
        title: 'Product Search',
        text: 'Scan a barcode, wherever the cursor is, or type any part of the name. It is found with a wrong letter too.',
        position: 'bottom',
      },
      {
        id: 'pos-grid',
        target: '[data-tour="pos-grid"]',
        title: 'Products',
        text: 'One click puts a product into the cart. The prices next to it add one box or one strip.',
        position: 'right',
      },
      {
        id: 'pos-cart',
        target: '[data-tour="pos-cart"]',
        title: 'Cart',
        text: 'The goods of one customer. Quantity, box or strip can be changed here, and what was removed comes back with Undo.',
        position: 'left',
      },
      {
        id: 'pos-pay',
        target: '[data-tour="pos-cart"]',
        title: 'Paying',
        text: 'Pay is below the goods: press Enter twice when the customer pays exactly, or type the amount in between. The change is shown, and the next customer can start.',
        position: 'left',
      },
      {
        id: 'pos-extras',
        target: '[data-tour="pos-cart"]',
        title: 'Customer, discount, note',
        text: 'The line above Pay opens the boxes for the name and phone of the customer, a discount on everything, and a note.',
        position: 'left',
      },
      {
        id: 'pos-hold',
        target: '[data-tour="pos-cart"]',
        title: 'Hold Sale',
        text: 'Need to serve another customer? Hold the current sale and come back to it later.',
        position: 'left',
      },
    ],
  },

  // ─── 4. Inventory Tour ────────────────────────────────────────────────────
  {
    id: 'inventory',
    name: 'Stock',
    description: 'Manage products, batches, and stock levels',
    route: '/inventory',
    requiredPermission: 'inventory.products.view',
    steps: [
      {
        id: 'inv-tabs',
        target: '[data-tour="inv-tabs"]',
        title: 'The parts of the stock',
        text: 'Products, batches and their expiry, what to buy, stock counts, corrections, and what was sold.',
        position: 'bottom',
      },
      {
        id: 'inv-search',
        target: '[data-tour="inv-search"]',
        title: 'Search & Filter',
        text: 'Quickly find products by name, barcode, or category.',
        position: 'bottom',
      },
      {
        id: 'inv-add-product',
        target: '[data-tour="inv-add-product"]',
        title: 'Add Product',
        text: 'Add a new product to your inventory with details like name, pricing, and units.',
        position: 'bottom',
        requiredPermission: 'inventory.products.manage',
      },
      {
        id: 'inv-bulk-import',
        target: '[data-tour="inv-bulk-import"]',
        title: 'Many products at once',
        text: 'Enter stock, change prices, import and export lists, edit the categories, or delete several products.',
        position: 'bottom',
        requiredPermission: 'inventory.products.bulk_import',
      },
    ],
  },

  // ─── 5. Transactions Tour ─────────────────────────────────────────────────
  {
    id: 'transactions',
    name: 'Sales',
    description: 'View sales, process returns, and void transactions',
    route: '/transactions',
    requiredPermission: 'finance.transactions.view',
    steps: [
      {
        id: 'txn-filter',
        target: '[data-tour="txn-filter"]',
        title: 'Filter Transactions',
        text: 'Filter by date range, transaction type (sale, return, void), or search by transaction number.',
        position: 'bottom',
      },
      {
        id: 'txn-list',
        target: '[data-tour="txn-list"]',
        title: 'Transaction List',
        text: 'All transactions appear here. Click any row to see full details including items sold.',
        position: 'top',
      },
    ],
  },

  // ─── 6. Expenses Tour ─────────────────────────────────────────────────────
  {
    id: 'expenses',
    name: 'Expenses',
    description: 'Track expenses and manage cash drops',
    route: '/expenses',
    requiredPermission: 'finance.expenses.view',
    steps: [
      {
        id: 'expense-list',
        target: '[data-tour="expense-list"]',
        title: 'Expenses List',
        text: 'All recorded expenses appear here. Track rent, utilities, supplies, and other costs.',
        position: 'top',
      },
      {
        id: 'expense-add',
        target: '[data-tour="expense-add"]',
        title: 'Add Expense',
        text: 'Record a new expense with amount, category, and payment method.',
        position: 'bottom',
        requiredPermission: 'finance.expenses.manage',
      },
    ],
  },

  // ─── 7. Shifts Tour ───────────────────────────────────────────────────────
  {
    id: 'shifts',
    name: 'Shifts',
    description: 'Open and close shifts, track cash in the drawer',
    route: '/shifts',
    requiredPermission: 'finance.shifts.view',
    steps: [
      {
        id: 'shift-status',
        target: '[data-tour="shift-status"]',
        title: 'Current Shift',
        text: 'See the current shift status, who opened it, and when it started.',
        position: 'bottom',
      },
      {
        id: 'shift-open',
        target: '[data-tour="shift-open"]',
        title: 'Open Shift',
        text: 'Start a new shift by entering the opening cash amount in the drawer.',
        position: 'bottom',
      },
      {
        id: 'shift-close',
        target: '[data-tour="shift-close"]',
        title: 'Close Shift',
        text: 'Close the current shift. The system automatically calculates expected cash based on sales, returns, and expenses.',
        position: 'bottom',
      },
    ],
  },

  // ─── 8. Purchases Tour ────────────────────────────────────────────────────
  {
    id: 'purchases',
    name: 'Purchases',
    description: 'Track supplier purchases and installment payments',
    route: '/purchases',
    requiredPermission: 'purchases.view',
    steps: [
      {
        id: 'purchases-list',
        target: '[data-tour="purchases-list"]',
        title: 'Invoices',
        text: 'All invoices of your suppliers: what is unpaid, what is late, and what was paid. Click one to open it.',
        position: 'top',
      },
      {
        id: 'purchases-add',
        target: '[data-tour="purchases-add"]',
        title: 'New invoice',
        text: 'Goods have arrived? Type the invoice, or take it from a file.',
        position: 'bottom',
        requiredPermission: 'purchases.manage',
      },
      {
        id: 'purchases-suppliers',
        target: '[data-tour="purchases-suppliers"]',
        title: 'Suppliers & debts',
        text: 'What you owe to whom, and every single payment with its day.',
        position: 'bottom',
      },
    ],
  },

  // ─── 9. Profit Tour ───────────────────────────────────────────────────────
  {
    id: 'profit-loss',
    name: 'Profit',
    description: 'See what is left for you after everything is paid',
    route: '/profit',
    steps: [
      {
        id: 'profit-days',
        target: '[data-tour="profit-days"]',
        title: 'Which days?',
        text: 'Choose the days, or one of the buttons such as this month.',
        position: 'bottom',
      },
      {
        id: 'profit-sum',
        target: '[data-tour="profit-sum"]',
        title: 'What is left for you',
        text: 'From the sales go off what the goods cost, what was broken or expired, and the expenses. The rest is your profit.',
        position: 'bottom',
      },
      {
        id: 'profit-parts',
        target: '[data-tour="profit-parts"]',
        title: 'Where it comes from',
        text: 'Day by day, product by product, the expenses, and how cash and bank moved.',
        position: 'top',
      },
    ],
  },

  // ─── 11. Users Tour ───────────────────────────────────────────────────────
  {
    id: 'users',
    name: 'Users',
    description: 'Manage staff accounts and permissions',
    route: '/users',
    requiredRole: ['admin'],
    steps: [
      {
        id: 'users-list',
        target: '[data-tour="users-list"]',
        title: 'User List',
        text: 'All staff accounts are listed here with their roles and status.',
        position: 'top',
      },
      {
        id: 'users-add',
        target: '[data-tour="users-add"]',
        title: 'Add User',
        text: 'Create accounts for your staff, and tick in plain sentences what each of them may do.',
        position: 'bottom',
      },
    ],
  },

  // ─── 12. Audit Log Tour ───────────────────────────────────────────────────
  {
    id: 'audit',
    name: 'Audit Log',
    description: 'Review all system activity',
    route: '/audit',
    requiredRole: ['admin'],
    steps: [
      {
        id: 'audit-filter',
        target: '[data-tour="audit-filter"]',
        title: 'Filter Activity',
        text: 'Filter the audit log by user, action type, or date range to find specific events.',
        position: 'bottom',
      },
      {
        id: 'audit-list',
        target: '[data-tour="audit-list"]',
        title: 'Activity Log',
        text: 'Every action in the system is recorded here — sales, stock changes, user logins, and more.',
        position: 'top',
      },
    ],
  },

  // ─── 13. Settings Tour ────────────────────────────────────────────────────
  {
    id: 'settings',
    name: 'Settings',
    description: 'Configure your pharmacy system',
    route: '/settings',
    tab: 'general',
    requiredRole: ['admin'],
    steps: [
      {
        id: 'settings-pharmacy',
        target: '[data-tour="settings-pharmacy"]',
        title: 'Pharmacy Details',
        text: 'Set your pharmacy name, address, and contact info. This appears on receipts.',
        position: 'bottom',
      },
      {
        id: 'settings-receipt',
        target: '[data-tour="settings-receipt"]',
        title: 'Receipt Settings',
        text: 'Customize what appears on printed receipts — header, footer, and layout.',
        position: 'bottom',
      },
    ],
  },
];

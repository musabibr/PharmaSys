const { contextBridge, ipcRenderer } = require('electron');

/**
 * Wrapper around ipcRenderer.invoke that auto-throws on IPC error responses.
 * The IPC layer returns { success: false, error: "..." } on failure instead of
 * throwing, so without this wrapper, errors are silently swallowed by callers.
 */
/** Told when the server no longer accepts the login on this device. */
const sessionListeners = new Set();

async function invoke(channel, ...args) {
    const result = await ipcRenderer.invoke(channel, ...args);
    if (
        result &&
        typeof result === 'object' &&
        result.success === false &&
        typeof result.error === 'string'
    ) {
        const err = new Error(result.error);
        err.code = result.code;
        err.statusCode = result.statusCode;
        if (err.code === 'SESSION_EXPIRED') sessionListeners.forEach((listener) => listener());
        throw err;
    }
    return result;
}

/** Electron strips an error of its code on the way to the screens: src/renderer-react/api/bridge.ts throws it there. */
function answersFailures(part) {
    return Object.fromEntries(Object.entries(part).map(([name, member]) => [
        name,
        typeof member !== 'function' ? answersFailures(member) : (...args) => {
            const answer = member(...args);
            if (!answer || typeof answer.then !== 'function') return answer;
            return answer.catch(({ message, code, statusCode }) => ({ failed: { message, code, statusCode } }));
        },
    ]));
}

// Practice mode begins in the language and the colours of the window it was opened from.
const look = process.argv.find((arg) => arg.startsWith('--practice-look='))?.slice('--practice-look='.length);
if (look && location.protocol === 'file:' && localStorage.getItem('pharmasys-practice-look') !== look) {
    const [language, theme] = look.split(',');
    localStorage.setItem('pharmasys-practice-look', look);
    localStorage.removeItem('pharmasys-lang-here');
    localStorage.setItem('pharmasys-lang', language);
    localStorage.setItem('pharmasys-theme', theme);
}

contextBridge.exposeInMainWorld('api', answersFailures({

    // ════════════════════════════════════════
    //  AUTHENTICATION & SESSION
    // ════════════════════════════════════════

    auth: {
        login: (username, password) =>
            invoke('auth:login', { username, password }),

        /** Which of these people may still log in, before anyone has. */
        getLoginUsers: (usernames) =>
            invoke('auth:getLoginUsers', usernames),

        logout: () =>
            invoke('auth:logout'),

        getCurrentUser: () =>
            invoke('auth:getCurrentUser'),

        changePassword: (currentPassword, newPassword) =>
            invoke('auth:changePassword', { currentPassword, newPassword }),

        // Security question — self-service password reset from the login page
        getSecurityQuestion: (username) =>
            invoke('auth:getSecurityQuestion', username),

        resetPasswordWithSecurityAnswer: (username, answer, newPassword) =>
            invoke('auth:resetPasswordWithSecurityAnswer', { username, answer, newPassword }),

        setSecurityQuestion: (question, answer) =>
            invoke('auth:setSecurityQuestion', { question, answer }),

        /** Returns a function that stops listening. */
        onSessionExpired: (callback) => {
            sessionListeners.add(callback);
            return () => sessionListeners.delete(callback);
        },
    },

    // ════════════════════════════════════════
    //  USER MANAGEMENT (admin only)
    // ════════════════════════════════════════

    users: {
        getAll: () =>
            invoke('users:getAll'),

        getById: (id) =>
            invoke('users:getById', id),

        create: (userData) =>
            invoke('users:create', userData),

        update: (id, data) =>
            invoke('users:update', { id, data }),

        resetPassword: (userId, newPassword) =>
            invoke('users:resetPassword', { userId, newPassword }),

        unlockAccount: (userId) =>
            invoke('users:unlockAccount', userId),
    },

    // ════════════════════════════════════════
    //  CATEGORIES
    // ════════════════════════════════════════

    categories: {
        getAll: () =>
            invoke('categories:getAll'),

        create: (name) =>
            invoke('categories:create', name),

        update: (id, name) =>
            invoke('categories:update', { id, name }),
    },

    // ════════════════════════════════════════
    //  PRODUCTS
    // ════════════════════════════════════════

    products: {
        getAll: () =>
            invoke('products:getAll'),

        getList: (filters) =>
            invoke('products:getList', filters),

        getStockList: (filters) =>
            invoke('products:getStockList', filters),

        getById: (id) =>
            invoke('products:getById', id),

        create: (productData) =>
            invoke('products:create', productData),

        update: (id, data) =>
            invoke('products:update', { id, data }),

        delete: (id) =>
            invoke('products:delete', id),

        search: (query) =>
            invoke('products:search', query),

        findByBarcode: (barcode) =>
            invoke('products:findByBarcode', barcode),

        getReplacements: (id) =>
            invoke('products:getReplacements', id),
        bulkCreate: (items) =>
            invoke('products:bulkCreate', items),

        getDeleteInfo: (id) =>
            invoke('products:getDeleteInfo', id),

        bulkDelete: (ids) =>
            invoke('products:bulkDelete', ids),

        getLookAlikes: (ids) =>
            invoke('products:getLookAlikes', ids),

        markDifferent: (firstId, secondId, different) =>
            invoke('products:markDifferent', { firstId, secondId, different }),

        getMerges: () =>
            invoke('products:getMerges'),

        merge: (keepId, goneId, options) =>
            invoke('products:merge', { keepId, goneId, options }),

        unmerge: (mergeId) =>
            invoke('products:unmerge', mergeId),
    },

    // ════════════════════════════════════════
    //  BATCHES
    // ════════════════════════════════════════

    batches: {
        getByProduct: (productId) =>
            invoke('batches:getByProduct', productId),

        getAvailable: (productId) =>
            invoke('batches:getAvailable', productId),

        getAllAvailable: (filters) =>
            invoke('batches:getAllAvailable', filters),

        create: (batchData) =>
            invoke('batches:create', batchData),

        update: (id, data) =>
            invoke('batches:update', { id, data }),

        getOverview: () =>
            invoke('batches:getOverview'),

        undo: (undoId) =>
            invoke('batches:undo', undoId),

        addFound: (productId, units, expiry) =>
            invoke('batches:addFound', { productId, units, expiry }),

        getReturns: (months) =>
            invoke('batches:getReturns', months),

        getExpiring: (days) =>
            invoke('batches:getExpiring', days),

        getExpired: () =>
            invoke('batches:getExpired'),


        updatePricesByProduct: (data) =>
            invoke('batches:updatePricesByProduct', data),

        previewBulkPriceUpdate: (opts) =>
            invoke('batches:previewBulkPriceUpdate', opts),

        applyBulkPriceUpdate: (opts) =>
            invoke('batches:applyBulkPriceUpdate', opts),

        applyManualPriceUpdate: (items) =>
            invoke('batches:applyManualPriceUpdate', items),

        getDeleteInfo: (id) =>
            invoke('batches:getDeleteInfo', id),

        bulkDelete: (ids) =>
            invoke('batches:bulkDelete', ids),
    },

    // ════════════════════════════════════════
    //  INVENTORY ADJUSTMENTS
    // ════════════════════════════════════════

    inventory: {
        reportDamage: (batchId, quantity, reason, type) =>
            invoke('inventory:reportDamage', { batchId, quantity, reason, type }),

        takeOut: (items, reason, type) =>
            invoke('inventory:takeOut', { items, reason, type }),

        getAdjustments: (filters) =>
            invoke('inventory:getAdjustments', filters),

        reverseAdjustment: (id) =>
            invoke('inventory:reverseAdjustment', id),
    },

    // ════════════════════════════════════════
    //  CASH DROPS
    // ════════════════════════════════════════

    cashDrops: {
        // user_id and shift_id injected server-side
        create: (amount, reason) =>
            invoke('cashDrops:create', { amount, reason }),

        getByShift: (shiftId) =>
            invoke('cashDrops:getByShift', shiftId),
    },

    // ════════════════════════════════════════
    //  CASH EXCHANGES
    // ════════════════════════════════════════

    cashExchanges: {
        getAll: (filters) =>
            invoke('cashExchanges:getAll', filters),

        getById: (id) =>
            invoke('cashExchanges:getById', id),

        create: (exchangeData) =>
            invoke('cashExchanges:create', exchangeData),

        getValidationSettings: () =>
            invoke('cashExchanges:getValidationSettings'),

        getTransferUse: (number, bank) =>
            invoke('cashExchanges:getTransferUse', number, bank),

        validateCashAvailability: (data) =>
            invoke('cashExchanges:validateCashAvailability', data),
    },

    // ════════════════════════════════════════
    //  TRANSACTIONS (POS)
    //  Note: user_id and shift_id are injected
    //  server-side — never sent from renderer
    // ════════════════════════════════════════

    transactions: {
        create: (transactionData) =>
            invoke('transactions:create', transactionData),

        getAll: (filters) =>
            invoke('transactions:getAll', filters),

        getById: (id) =>
            invoke('transactions:getById', id),

        getByCart: (cartId) =>
            invoke('transactions:getByCart', cartId),

        // userId injected server-side — only id and reason needed
        // force: admin-only flag to bypass stock checks on return voids
        void: (id, reason, force = false) =>
            invoke('transactions:void', { id, reason, force }),

        // Goods come back: the sale they are from, and what of it can come back
        findForReturn: (text) =>
            invoke('transactions:findForReturn', text),
        getForReturn: (id) =>
            invoke('transactions:getForReturn', id),

        // Create a return for some or all items from a sale
        createReturn: (returnData) =>
            invoke('transactions:return', returnData),

        // Sales history per product / batch
        getSalesByProduct: (filters) =>
            invoke('transactions:getSalesByProduct', filters ?? {}),

        // Sales that look as if they had been saved twice; pairs are [first id, second id]
        getDoubled: () =>
            invoke('transactions:getDoubled'),
        cancelDoubled: (pairs) =>
            invoke('transactions:cancelDoubled', pairs),
        setReal: (pairs, real) =>
            invoke('transactions:setReal', { pairs, real }),
    },

    // ════════════════════════════════════════
    //  EXPENSES
    // ════════════════════════════════════════

    expenses: {
        getCategories: () =>
            invoke('expenses:getCategories'),

        createCategory: (name) =>
            invoke('expenses:createCategory', name),

        getAll: (filters) =>
            invoke('expenses:getAll', filters),

        // user_id and shift_id injected server-side
        create: (expenseData) =>
            invoke('expenses:create', expenseData),

        update: (id, data) =>
            invoke('expenses:update', { id, data }),

        delete: (id, reason) =>
            invoke('expenses:delete', { id, reason }),

        updateCategory: (id, name) =>
            invoke('expenses:updateCategory', { id, name }),

        deleteCategory: (id) =>
            invoke('expenses:deleteCategory', id),
    },

    // ════════════════════════════════════════
    //  RECURRING EXPENSES
    // ════════════════════════════════════════

    recurringExpenses: {
        getAll: () =>
            invoke('recurringExpenses:getAll'),

        create: (data) =>
            invoke('recurringExpenses:create', data),

        update: (id, data) =>
            invoke('recurringExpenses:update', { id, data }),

        delete: (id) =>
            invoke('recurringExpenses:delete', id),

        toggleActive: (id) =>
            invoke('recurringExpenses:toggleActive', id),

        preview: () =>
            invoke('recurringExpenses:preview'),

        generate: (itemIds) =>
            invoke('recurringExpenses:generate', itemIds),
    },

    // ════════════════════════════════════════
    //  SHIFTS
    //  Note: userId injected server-side
    // ════════════════════════════════════════

    shifts: {
        open: (openingAmount) =>
            invoke('shifts:open', { openingAmount }),

        getLastCash: () =>
            invoke('shifts:getLastCash'),

        getExpectedCash: (shiftId) =>
            invoke('shifts:getExpectedCash', shiftId),

        close: (shiftId, actualCash, notes) =>
            invoke('shifts:close', { shiftId, actualCash, notes }),

        getCurrent: () =>
            invoke('shifts:getCurrent'),

        getReport: (shiftId) =>
            invoke('shifts:getReport', shiftId),

        getAll: (filters) =>
            invoke('shifts:getAll', filters),

        forceClose: (shiftId, actualCash, notes) =>
            invoke('shifts:forceClose', { shiftId, actualCash, notes }),

        updateOpeningAmount: (shiftId, openingAmount, reason) =>
            invoke('shifts:updateOpeningAmount', { shiftId, openingAmount, reason }),
    },

    // ════════════════════════════════════════
    //  HELD SALES
    //  Note: userId injected server-side
    // ════════════════════════════════════════

    held: {
        save: (items, customerNote, cart) =>
            invoke('held:save', { items, customerNote, cart }),

        getAll: () =>
            invoke('held:getAll'),

        delete: (id) =>
            invoke('held:delete', id),
    },

    // ════════════════════════════════════════
    //  REPORTS
    // ════════════════════════════════════════

    reports: {
        getProfit: (from, to) =>
            invoke('reports:getProfit', from, to),

        getDay: (date) =>
            invoke('reports:getDay', date),

        deadCapital: (days) =>
            invoke('reports:deadCapital', days),

        inventoryValuation: (filters) =>
            invoke('reports:inventoryValuation', filters),

        purchaseReport: (startDate, endDate, supplierId, paymentStatus) =>
            invoke('reports:purchaseReport', {
                start_date: startDate, end_date: endDate,
                supplier_id: supplierId || undefined,
                payment_status: paymentStatus || undefined,
            }),

        stockCheck: (days) =>
            invoke('reports:stockCheck', days),

        stockCheckOf: (productId, days) =>
            invoke('reports:stockCheckOf', productId, days),

        stockRecords: (productId, kind, page) =>
            invoke('reports:stockRecords', productId, kind, page),

        productMovements: (productId) =>
            invoke('reports:productMovements', productId),
    },

    // ════════════════════════════════════════
    //  DASHBOARD
    // ════════════════════════════════════════

    dashboard: {
        getToday: () =>
            invoke('dashboard:getToday'),
    },

    // ════════════════════════════════════════
    //  AUDIT LOGS (read-only, admin only)
    // ════════════════════════════════════════

    audit: {
        getAll: (filters) =>
            invoke('audit:getAll', filters),
        getProductHistory: (productId) =>
            invoke('audit:getProductHistory', productId),
        // No audit:log — all auditing is server-side only
    },

    // ════════════════════════════════════════
    //  SETTINGS
    // ════════════════════════════════════════

    settings: {
        get: (key) =>
            invoke('settings:get', key),

        getAll: () =>
            invoke('settings:getAll'),

        set: (key, value) =>
            invoke('settings:set', { key, value }),
    },

    // ════════════════════════════════════════
    //  BACKUP & RESTORE
    // ════════════════════════════════════════

    backup: {
        create: () =>
            invoke('backup:create'),

        list: () =>
            invoke('backup:list'),

        restore: (filename) =>
            invoke('backup:restore', { filename }),

        saveAs: (sourcePath) =>
            invoke('backup:saveAs', sourcePath),

        restoreFromFile: () =>
            invoke('backup:restoreFromFile'),
    },

    // ════════════════════════════════════════
    //  COPIES OF THE DATA ON OTHER COMPUTERS AND DISKS
    // ════════════════════════════════════════

    copies: {
        getPlaces: () =>
            invoke('copies:getPlaces'),

        remove: (id) =>
            invoke('copies:remove', id),

        saveOutside: () =>
            invoke('copies:saveOutside'),

        // The data itself is on this computer.
        getHere: async () => null,
        keepHere: () =>
            Promise.reject(new Error('This is the main computer: its data is here already.')),
        refreshHere: async () => null,
        stopHere: async () => null,
        takeOver: () =>
            Promise.reject(new Error('This is the main computer: its data is here already.')),
    },

    // ════════════════════════════════════════
    //  SUPPLIERS
    // ════════════════════════════════════════

    suppliers: {
        getAll: (includeInactive) =>
            invoke('suppliers:getAll', includeInactive),

        getById: (id) =>
            invoke('suppliers:getById', id),

        create: (data) =>
            invoke('suppliers:create', data),

        update: (id, data) =>
            invoke('suppliers:update', id, data),

        delete: (id) =>
            invoke('suppliers:delete', id),

        getDebts: () =>
            invoke('suppliers:getDebts'),

        getDuePayments: () =>
            invoke('suppliers:getDuePayments'),

        getOpenInvoices: (supplierId) =>
            invoke('suppliers:getOpenInvoices', supplierId),

        getPayments: (supplierId, page, limit) =>
            invoke('suppliers:getPayments', supplierId, page, limit),

        getDrawers: () =>
            invoke('suppliers:getDrawers'),

        pay: (data) =>
            invoke('suppliers:pay', data),

        undoPayment: (paymentId) =>
            invoke('suppliers:undoPayment', paymentId),
    },

    // ════════════════════════════════════════
    //  PURCHASES
    // ════════════════════════════════════════

    purchases: {
        getAll: (filters) =>
            invoke('purchases:getAll', filters),

        getById: (id) =>
            invoke('purchases:getById', id),

        getItems: (purchaseId) =>
            invoke('purchases:getItems', purchaseId),

        getPayments: (purchaseId) =>
            invoke('purchases:getPayments', purchaseId),

        create: (data) =>
            invoke('purchases:create', data),

        update: (id, data) =>
            invoke('purchases:update', id, data),

        delete: (id, force) =>
            invoke('purchases:delete', id, force),

        addItems: (purchaseId, data) =>
            invoke('purchases:addItems', purchaseId, data),

        markPaymentPaid: (paymentId, paymentMethod, referenceNumber, paidAmount, adjustmentStrategy) =>
            invoke('purchases:markPaymentPaid', paymentId, paymentMethod, referenceNumber, paidAmount, adjustmentStrategy),

        updatePaymentSchedule: (purchaseId, payments) =>
            invoke('purchases:updateSchedule', purchaseId, payments),
        replaceUnpaidSchedule: (purchaseId, payments) =>
            invoke('purchases:replaceUnpaidSchedule', purchaseId, payments),

        getAgingPayments: () =>
            invoke('purchases:getAgingPayments'),

        getOverdueSummary: () =>
            invoke('purchases:getOverdueSummary'),

        getUpcomingPayments: () =>
            invoke('purchases:getUpcomingPayments'),

        getUpcomingSummary: () =>
            invoke('purchases:getUpcomingSummary'),

        getPendingItems: (purchaseId) =>
            invoke('purchases:getPendingItems', purchaseId),

        completePendingItem: (pendingItemId, itemData) =>
            invoke('purchases:completePendingItem', pendingItemId, itemData),

        deletePendingItem: (pendingItemId) =>
            invoke('purchases:deletePendingItem', pendingItemId),

        updatePendingItem: (pendingItemId, rawData, notes) =>
            invoke('purchases:updatePendingItem', pendingItemId, rawData, notes),

        updatePayment: (paymentId, data) =>
            invoke('purchases:updatePayment', { paymentId, data }),

        unmarkPaymentPaid: (paymentId) =>
            invoke('purchases:unmarkPaymentPaid', paymentId),

        deletePayment: (paymentId) =>
            invoke('purchases:deletePayment', paymentId),

        updateItem: (itemId, data) =>
            invoke('purchases:updateItem', { itemId, data }),

        deleteItem: (itemId) =>
            invoke('purchases:deleteItem', itemId),

        merge: (targetId, sourceIds) =>
            invoke('purchases:merge', targetId, sourceIds),

        getAllPendingItems: (filters) =>
            invoke('purchases:getAllPendingItems', filters),

        getProductsBySupplier: (supplierId, filters) =>
            invoke('purchases:getProductsBySupplier', supplierId, filters),

        getSuppliersByProduct: (productId, page, limit) =>
            invoke('purchases:getSuppliersByProduct', productId, page, limit),

        getProductHistory: (productId, filters) =>
            invoke('purchases:getProductHistory', productId, filters),

        matchContext: (productIds, supplierId) =>
            invoke('purchases:matchContext', productIds, supplierId),
    },

    // ════════════════════════════════════════
    //  PURCHASE ORDERS
    // ════════════════════════════════════════

    purchaseOrders: {
        list: (filters) =>
            invoke('purchaseOrders:list', filters),

        getById: (id) =>
            invoke('purchaseOrders:getById', id),
    },

    // ════════════════════════════════════════
    //  ORDER LIST: WHAT IS NEEDED
    // ════════════════════════════════════════

    orderList: {
        getAll: () =>
            invoke('orderList:getAll'),

        getToBuy: (days) =>
            invoke('orderList:getToBuy', days),

        getLow: () =>
            invoke('orderList:getLow'),

        getArrived: (filters) =>
            invoke('orderList:getArrived', filters),

        add: (input) =>
            invoke('orderList:add', input),

        addMany: (items) =>
            invoke('orderList:addMany', items),

        update: (id, change) =>
            invoke('orderList:update', id, change),

        remove: (id) =>
            invoke('orderList:remove', id),

        restore: (id) =>
            invoke('orderList:restore', id),
    },

    // ════════════════════════════════════════
    //  PDF PARSING
    // ════════════════════════════════════════

    pdf: {
        parsePython: (buffer) =>
            invoke('pdf:parsePython', buffer),
        save: (html, name) =>
            invoke('pdf:save', html, name),
        openWhatsApp: () =>
            invoke('whatsapp:open'),
    },

    // ════════════════════════════════════════
    //  RECEIPT PRINTER OF THIS COMPUTER
    // ════════════════════════════════════════

    receiptPrinter: {
        getChoice: () =>
            invoke('receipt:getPrinter'),
        getPrinters: () =>
            invoke('receipt:listPrinters'),
        save: (choice) =>
            invoke('receipt:savePrinter', choice),
        print: (html, printer, paper, byHand) =>
            invoke('receipt:print', html, printer, paper, byHand),
    },

    // ════════════════════════════════════════
    //  CYCLE COUNTS
    // ════════════════════════════════════════

    cycleCounts: {
        getAll: () =>
            invoke('cycleCounts:getAll'),

        getProducts: () =>
            invoke('cycleCounts:getProducts'),

        getById: (id) =>
            invoke('cycleCounts:getById', id),

        create: (data) =>
            invoke('cycleCounts:create', data),

        start: (id, productIds) =>
            invoke('cycleCounts:start', id, productIds),

        addProducts: (id, productIds) =>
            invoke('cycleCounts:addProducts', id, productIds),

        recordCount: (itemId, counted_quantity, entry) =>
            invoke('cycleCounts:recordCount', { ...entry, itemId, counted_quantity }),

        confirmCount: (itemId, counted_quantity, entry) =>
            invoke('cycleCounts:confirmCount', { ...entry, itemId, counted_quantity }),

        clearCount: (itemId) =>
            invoke('cycleCounts:clearCount', itemId),

        complete: (id, how) =>
            invoke('cycleCounts:complete', id, how),

        cancel: (id) =>
            invoke('cycleCounts:cancel', id),

        reopen: (id) =>
            invoke('cycleCounts:reopen', id),

        startDaily: (name) =>
            invoke('cycleCounts:startDaily', name),

        removeItem: (itemId) =>
            invoke('cycleCounts:removeItem', itemId),

        addToEarlier: (itemId) =>
            invoke('cycleCounts:addToEarlier', itemId),

        correct: (itemId, quantity) =>
            invoke('cycleCounts:correct', itemId, quantity),

        assign: (id, to) =>
            invoke('cycleCounts:assign', id, to),
    },

    // Full counts, cut into parts
    countRounds: {
        getAll: () =>
            invoke('countRounds:getAll'),

        getById: (id) =>
            invoke('countRounds:getById', id),

        getPart: (partId) =>
            invoke('countRounds:getPart', partId),

        getItems: (id) =>
            invoke('countRounds:getItems', id),

        create: (data) =>
            invoke('countRounds:create', data),

        change: (id, data) =>
            invoke('countRounds:change', id, data),

        openPart: (id, partId) =>
            invoke('countRounds:openPart', id, partId),

        walk: (id) =>
            invoke('countRounds:walk', id),

        countAgain: (partId, again) =>
            invoke('countRounds:countAgain', partId, again),

        setAbsent: (id, productIds, absent) =>
            invoke('countRounds:setAbsent', id, productIds, absent),

        lookAgain: (id, productIds, again) =>
            invoke('countRounds:lookAgain', id, productIds, again),

        finish: (id) =>
            invoke('countRounds:finish', id),

        reopen: (id) =>
            invoke('countRounds:reopen', id),
    },

    // ════════════════════════════════════════
    //  APP INFO
    // ════════════════════════════════════════

    app: {
        info: () =>
            invoke('app:info'),

        restart: () =>
            invoke('app:restart'),
    },

    // ════════════════════════════════════════
    //  DEVICE CONFIG (LAN multi-client)
    // ════════════════════════════════════════

    device: {
        getConfig: () =>
            invoke('device:getConfig'),

        saveConfig: (config) =>
            invoke('device:saveConfig', config),

        getMainStatus: () =>
            invoke('device:getMainStatus'),

        makeReachable: () =>
            invoke('device:makeReachable'),

        setAutostart: (on) =>
            invoke('device:setAutostart', on),
    },

    // ════════════════════════════════════════
    //  LAN DISCOVERY
    // ════════════════════════════════════════

    discovery: {
        scan: () =>
            invoke('discovery:scan'),
    },

    // ════════════════════════════════════════
    //  CONNECTION TO THE SERVER
    // ════════════════════════════════════════

    connection: {
        /** This is the server. */
        onChange: (callback) => {
            callback(true, null);
            return () => {};
        },
        onChanges: (callback) => {
            const pass = (_event, topics) => callback(topics);
            ipcRenderer.on('live:changed', pass);
            return () => { ipcRenderer.removeListener('live:changed', pass); };
        },
        getDevices: () =>
            invoke('live:getDevices'),
        getClockOffset: async () => 0,
        getClockDoubt: () =>
            invoke('clock:getDoubt'),
        confirmClock: () =>
            invoke('clock:confirm'),
        openClock: () =>
            invoke('clock:open'),
    },

    // ════════════════════════════════════════
    //  THE WINDOW ITSELF
    // ════════════════════════════════════════

    /** Practice mode: an invented pharmacy, in a window of its own. */
    practice: {
        /** Is this the window with the invented pharmacy? */
        isOn: () => process.argv.includes('--practice-room'),
        isOffered: () => process.argv.includes('--offers-practice'),
        start: (language, theme) => invoke('practice:start', language, theme),
        enter: (role) => invoke('practice:enter', role),
        getDone: () => invoke('practice:getDone'),
        tick: (task, isDone) => invoke('practice:tick', task, isDone),
        onDone: (callback) => {
            const listener = (_event, task) => callback(task);
            ipcRenderer.on('practice:done', listener);
            return () => ipcRenderer.removeListener('practice:done', listener);
        },
        restart: () => invoke('practice:restart'),
        close: () => invoke('practice:close'),
    },

    windowBar: {
        /** The screens draw the top edge of the window. */
        isOurs: () => process.argv.includes('--own-window-bar'),
        act: (action) =>
            invoke('window:act', action),
        setColors: (color, symbolColor) =>
            invoke('window:colors', color, symbolColor),
    },

    // ════════════════════════════════════════
    //  STARTUP NOTIFICATIONS
    // ════════════════════════════════════════

    notifyReady: () =>
        ipcRenderer.send('app:ready'),

    onStartupRecurringGenerated: (callback) => {
        ipcRenderer.on('startup:recurringGenerated', (_event, data) => callback(data));
    },
}));

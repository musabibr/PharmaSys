/**
 * REST-based preload for LAN client mode.
 *
 * Exposes the same window.api shape as preload.js, but routes through
 * fetch() to the remote PharmaSys server instead of Electron IPC.
 *
 * Passed via webPreferences.additionalArguments:
 *   --server-url=http://192.168.1.100:3001
 *   --server-id=…   whose address that was, once it is known
 */

const { contextBridge, ipcRenderer } = require('electron');

// ─── The main device ────────────────────────────────────────────────────────

const argument = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);

/** Changes when the main device gets another address. */
let serverUrl = argument('server-url') || 'http://localhost:3001';
/** Which main device it is. Another one may have its old address. */
let serverId = argument('server-id') || '';
/** The highest turn seen of it (identity.ts). The computer that was replaced has a lower one: nobody goes back to it. */
let serverTurn = Number(argument('server-turn')) || 0;
/** The same as PROTOCOL in src/transport/identity.ts. */
const PROTOCOL = 5;

// ─── Token Management ───────────────────────────────────────────────────────

let _token = null;

/** Told when the server no longer accepts the login on this device. */
const sessionListeners = new Set();

function setToken(token) {
  _token = token;
  stream.abort(); // it belonged to the login before
}

function authHeaders() {
  const h = { 'Content-Type': 'application/json' };
  if (_token) h['x-session-token'] = _token;
  return h;
}

// ─── Connection ─────────────────────────────────────────────────────────────

/** A busy server answers late, one that is gone not at all. */
const SILENCE_MS = 5_000;
const LOOK_EVERY_MS = 3_000;
/** So many attempts, and it is searched for on the network. */
const LOOK_ELSEWHERE_AFTER = 3;

const connectionListeners = new Set();
let lookingAround;                  // the timer that notices a server that went away
let line = new AbortController();   // aborted when the server is lost, with everything that waits for it
let comingBack = null;              // while it is lost: resolves when it answers again
let reason = null;                  // why it is lost
let firstLook = null;               // resolves when the main device has answered for the first time
let clockOffset = 0;                // how far the clock of the main device is ahead, in ms

const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

async function whoIsAt(url) {
  try {
    const asked = Date.now();
    const res = await fetch(`${url}/health`, { signal: AbortSignal.timeout(SILENCE_MS) });
    const server = await res.json();
    if (!res.ok || server.status !== 'ok') return null;
    return { ...server, offset: typeof server.now === 'number' ? server.now - (asked + Date.now()) / 2 : 0 };
  } catch {
    return null;
  }
}

const isOurs = (server) => server?.id === serverId && (server.turn ?? 0) >= serverTurn;

/** Is it our main device that answers, and one we can work with? If not, `reason` says why. */
async function isServerThere() {
  const server = await whoIsAt(serverUrl);
  if (!server) reason = 'silent';
  else if (serverId && server.id && !isOurs(server)) reason = 'another';
  else if ((server.protocol ?? 1) < PROTOCOL) reason = 'server-old';
  else if (server.protocol > PROTOCOL) reason = 'client-old';
  else reason = null;
  if (reason) return false;

  clockOffset = server.offset;
  if (server.id && (!serverId || server.turn > serverTurn)) await follow(serverUrl, server);
  return true;
}

/** From now on this is the main device, wherever it is, and also after a restart. */
async function follow(url, { id, turn = 0 }) {
  serverUrl = url;
  serverId = id;
  serverTurn = turn;
  const { hostname, port } = new URL(url);
  await ipcRenderer.invoke('device:serverFound', { host: hostname, port: Number(port), id: serverId, turn: serverTurn }).catch(() => {});
}

/** The router may have given it another address. */
async function lookElsewhere() {
  if (!serverId) return;
  const found = await ipcRenderer.invoke('discovery:find', serverId, serverTurn).catch(() => null);
  if (!found?.ip) return;
  const url = `http://${found.ip}:${found.port}`;
  if (url === serverUrl) return;
  const server = await whoIsAt(url);
  if (isOurs(server)) await follow(url, server);
}

function tellAboutConnection() {
  connectionListeners.forEach((listener) => listener(!comingBack, comingBack ? reason : null));
}

/** Resolves once the server answers: at once, or when it is back. */
async function serverAnswers() {
  if (comingBack) return comingBack;
  if (await isServerThere()) return undefined;
  if (comingBack) return comingBack; // another request was faster to notice
  comingBack = (async () => {
    await null; // so that comingBack is set
    tellAboutConnection();
    line.abort();
    for (let attempt = 1, told = reason; ; attempt++) {
      await pause(1_000);
      if (await isServerThere()) break;
      if (told !== reason) tellAboutConnection();
      told = reason;
      if (attempt % LOOK_ELSEWHERE_AFTER === 0) await lookElsewhere();
    }
    line = new AbortController();
    comingBack = null;
    tellAboutConnection();
  })();
  return comingBack;
}

// ─── HTTP Helpers ────────────────────────────────────────────────────────────

/** Longer than anything should take. */
const ANSWER_MS = 60_000;
/** This long after the user asked for it, a change can still be carried out. */
const RESEND_MS = 30_000;
const ATTEMPTS = 8;

/** Build an Error carrying the transport's code/status, matching preload.js. */
function apiError(message, code, statusCode) {
  const err = new Error(message);
  err.code = code;
  if (statusCode !== undefined) err.statusCode = statusCode;
  return err;
}

/** The server doesn't know this login any more. Not if it is a late answer from before a logout. */
function isLoggedOut({ code }, token) {
  if (code !== 'SESSION_EXPIRED' || !token || token !== _token) return;
  setToken(null);
  sessionListeners.forEach((listener) => listener());
}

/**
 * Ask once. Throws on failure, exactly like invoke() in preload.js: the screens
 * are the same for both, so an answer that is only marked as failed would count
 * as a success here. NO_ANSWER means that nobody knows what the server has done.
 */
async function send(method, path, body, number) {
  await (firstLook ??= serverAnswers()); // nothing goes to a computer we don't know
  const opts = { method, headers: authHeaders(), signal: AbortSignal.any([line.signal, AbortSignal.timeout(ANSWER_MS)]) };
  const token = _token;
  if (number) opts.headers['Idempotency-Key'] = number;
  if (body !== undefined) opts.body = JSON.stringify(body);

  let res;
  let json;
  try {
    res = await fetch(`${serverUrl}${path}`, opts);
    json = await res.json();
  } catch {
    const host = serverUrl.replace('http://', '');
    throw apiError(
      `Cannot reach server at ${host}. Make sure the server is running and both devices are on the same network.`,
      'NO_ANSWER'
    );
  }

  if (!res.ok) {
    isLoggedOut(json, token);
    throw apiError(json.error || 'Request failed', json.code || 'UNKNOWN', res.status);
  }
  return json.data;
}

/** Ask again until there is an answer, or until `isLate`. Nothing is done twice by that: see ask and change. */
async function sendUntilAnswered(method, path, body, number, isLate = () => false) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await send(method, path, body, number);
    } catch (err) {
      if (err.code !== 'NO_ANSWER' || attempt === ATTEMPTS) throw err;
      await pause(100 * attempt);
      await serverAnswers();
      if (isLate()) throw err;
    }
  }
}

/** A question changes nothing, so it can be asked any number of times. */
function ask(method, path, body) { return sendUntilAnswered(method, path, body); }

/**
 * A change has a number. The server saves it together with the change, and
 * answers the same number with the same answer instead of saving twice.
 */
async function change(method, path, body) {
  const number = crypto.randomUUID();
  const start = Date.now();
  try {
    return await sendUntilAnswered(method, path, body, number, () => Date.now() - start > RESEND_MS);
  } catch (err) {
    if (err.code !== 'NO_ANSWER') throw err;
  }
  // The user may be doing something else by now, so it isn't carried out any more. But was it, back then?
  const { saved, answer } = await ask('POST', `/api/v1/requests/${number}/settle`).catch((err) => {
    if (err.code !== 'SESSION_EXPIRED') throw err;
    throw apiError('The connection was lost and you were logged out, so it is not known whether this was saved. Log in and check before you do it again.', 'UNCERTAIN');
  });
  if (saved) return answer;
  throw apiError('There was no connection to the server, and nothing was saved. Please do it again.', 'NOT_SAVED');
}

function get(path)         { return ask('GET', path); }
function post(path, body)  { return change('POST',   path, body); }
function put(path, body)   { return change('PUT',    path, body); }
function patch(path, body) { return change('PATCH',  path, body); }
function del(path, body)   { return change('DELETE', path, body); }

// ─── What others change ──────────────────────────────────────────────────────

const changeListeners = new Set();
let listening = null;                // while somebody wants to know
let stream = new AbortController();  // aborted when it is for another login, or for nobody

/** One request that stays open. The server writes a line into it for each change. */
async function listen() {
  let missed = false;
  while (changeListeners.size > 0) {
    if (stream.signal.aborted) stream = new AbortController();
    if (_token && !comingBack) {
      const [again, token] = [missed, _token];
      missed = true; // from now on, whenever it has to be opened another time
      try {
        const signal = AbortSignal.any([line.signal, stream.signal]);
        const name = encodeURIComponent(argument('device-name') || '');
        const res = await fetch(`${serverUrl}/api/v1/live?device=${name}`, { headers: authHeaders(), signal });
        if (res.ok) await readChanges(res.body.getReader(), again);
        else isLoggedOut(await res.json(), token); // better now than when the customer wants to pay
      } catch { /* it is opened again */ }
    }
    await pause(1_000);
    if (comingBack) await comingBack;
  }
  listening = null;
}

async function readChanges(reader, again) {
  const tell = (topics) => changeListeners.forEach((listener) => listener(topics));
  const decoder = new TextDecoder();
  if (again) tell(null);
  for (let text = ''; ;) {
    const { done, value } = await reader.read();
    if (done) return;
    const lines = (text + decoder.decode(value, { stream: true })).split('\n');
    text = lines.pop();
    for (const row of lines) if (row.startsWith('data: ')) tell(JSON.parse(row.slice(6)));
  }
}

/** For what needs the disk or a program of the server itself. */
function onServerOnly(message) {
  return async () => { throw apiError(message, 'NOT_AVAILABLE'); };
}

/** Build query string from an object, filtering out null/undefined/empty values */
function qs(params) {
  if (!params || typeof params !== 'object') return '';
  const entries = Object.entries(params).filter(([, v]) => v != null && v !== '');
  if (entries.length === 0) return '';
  return '?' + new URLSearchParams(entries).toString();
}

// ─── Expose API ──────────────────────────────────────────────────────────────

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

contextBridge.exposeInMainWorld('api', answersFailures({

  // ════════════════════════════════════════
  //  AUTHENTICATION & SESSION
  // ════════════════════════════════════════

  auth: {
    // Note: request() now throws on failure, so the old `if (result?.error)`
    // guards here are gone — a bad login propagates as a thrown Error and is
    // caught by LoginPage, same as in Electron/IPC mode.
    login: async (username, password) => {
      const result = await send('POST', '/api/v1/auth/login', { username, password });
      setToken(result.token);
      return { success: true, user: result.user };
    },

    getLoginUsers: async (usernames) => ask('POST', '/api/v1/auth/login-users', { usernames }),

    logout: async () => {
      const answer = send('POST', '/api/v1/auth/logout', {});
      setToken(null); // logged out here even if the server can't be reached
      return answer;
    },

    // Deliberately does NOT propagate a failure: "not logged in" is the
    // normal answer to a session check, not an exceptional one.
    getCurrentUser: async () => {
      if (!_token) return { success: false, user: null };
      try {
        const result = await get('/api/v1/auth/me');
        return { success: true, user: result };
      } catch {
        return { success: false, user: null };
      }
    },

    changePassword: async (currentPassword, newPassword) =>
      send('POST', '/api/v1/auth/change-password', { currentPassword, newPassword }),

    getSecurityQuestion: async (username) =>
      get(`/api/v1/auth/security-question?username=${encodeURIComponent(username)}`),

    resetPasswordWithSecurityAnswer: async (username, answer, newPassword) =>
      send('POST', '/api/v1/auth/reset-password', { username, answer, newPassword }),

    setSecurityQuestion: async (question, answer) =>
      send('POST', '/api/v1/auth/security-question/set', { question, answer }),

    /** Returns a function that stops listening. */
    onSessionExpired: (callback) => {
      sessionListeners.add(callback);
      return () => sessionListeners.delete(callback);
    },
  },

  // ════════════════════════════════════════
  //  USER MANAGEMENT
  // ════════════════════════════════════════

  users: {
    getAll:   async ()          => get('/api/v1/users'),
    getById:  async (id)        => get(`/api/v1/users/${id}`),
    create:   async (userData)  => post('/api/v1/users', userData),
    update:   async (id, data)  => put(`/api/v1/users/${id}`, data),

    resetPassword: async (userId, newPassword) =>
      post(`/api/v1/users/${userId}/reset-password`, { newPassword }),

    unlockAccount: async (userId) => post(`/api/v1/users/${userId}/unlock`, {}),
  },

  // ════════════════════════════════════════
  //  CATEGORIES
  // ════════════════════════════════════════

  categories: {
    getAll: async ()           => get('/api/v1/categories'),
    create: async (name)       => post('/api/v1/categories', { name }),
    update: async (id, name)   => put(`/api/v1/categories/${id}`, { name }),
  },

  // ════════════════════════════════════════
  //  PRODUCTS
  // ════════════════════════════════════════

  products: {
    getAll:        async ()             => get('/api/v1/products'),
    getList:       async (filters)      => get(`/api/v1/products/list${qs(filters)}`),
    getStockList:  async (filters)      => get(`/api/v1/products/stock-list${qs(filters)}`),
    getById:       async (id)           => get(`/api/v1/products/${id}`),
    create:        async (productData)  => post('/api/v1/products', productData),
    update:        async (id, data)     => put(`/api/v1/products/${id}`, data),
    delete:        async (id)           => del(`/api/v1/products/${id}`),
    search:        async (query)        => get(`/api/v1/products/search?q=${encodeURIComponent(query)}`),
    findByBarcode: async (barcode)      => get(`/api/v1/products/barcode/${encodeURIComponent(barcode)}`),
    getReplacements: async (id)         => get(`/api/v1/products/${id}/replacements`),
    bulkCreate:    async (items)        => post('/api/v1/products/bulk', items),
    getDeleteInfo: async (id)           => get(`/api/v1/products/${id}/delete-info`),
    bulkDelete:    async (ids)          => post('/api/v1/products/bulk-delete', { ids }),
    getLookAlikes: async (ids)          => get(`/api/v1/products/look-alikes${ids ? qs({ first: ids[0], second: ids[1] }) : ''}`),
    markDifferent: async (firstId, secondId, different) => post('/api/v1/products/look-alikes/different', { firstId, secondId, different }),
    getMerges:     async ()             => get('/api/v1/products/merges'),
    merge:         async (keepId, goneId, options) => post('/api/v1/products/merges', { keepId, goneId, options }),
    unmerge:       async (mergeId)      => post(`/api/v1/products/merges/${mergeId}/undo`, {}),
  },

  // ════════════════════════════════════════
  //  BATCHES
  // ════════════════════════════════════════

  batches: {
    getByProduct:                  async (productId) => get(`/api/v1/batches/by-product/${productId}`),
    getAvailable:                  async (productId) => get(`/api/v1/batches/available/${productId}`),
    getAllAvailable:                async (filters)   => get(`/api/v1/batches/available${qs(filters)}`),
    create:                        async (batchData) => post('/api/v1/batches', batchData),
    update:                        async (id, data)  => put(`/api/v1/batches/${id}`, data),
    getOverview:                   async ()          => get('/api/v1/batches/overview'),
    undo:                          async (undoId)    => post('/api/v1/batches/undo', { undoId }),
    addFound:                      async (productId, units, expiry) => post('/api/v1/batches/found', { productId, units, expiry }),
    getReturns:                    async (months)    => get(`/api/v1/batches/returns?months=${months}`),
    getExpiring:                   async (days)      => get(`/api/v1/batches/expiring?days=${days}`),
    getExpired:                    async ()          => get('/api/v1/batches/expired'),
    updatePricesByProduct:         async (data)      => post('/api/v1/batches/update-prices', data),
    previewBulkPriceUpdate:        async (opts)      => ask('POST', '/api/v1/batches/price-update/preview', opts),
    applyBulkPriceUpdate:          async (opts)      => post('/api/v1/batches/price-update/apply', opts),
    applyManualPriceUpdate:        async (items)     => post('/api/v1/batches/price-update/manual', items),
    getDeleteInfo:                 async (id)        => get(`/api/v1/batches/${id}/delete-info`),
    bulkDelete:                    async (ids)       => post('/api/v1/batches/bulk-delete', { ids }),
  },

  // ════════════════════════════════════════
  //  INVENTORY ADJUSTMENTS
  // ════════════════════════════════════════

  inventory: {
    reportDamage: async (batchId, quantity, reason, type) =>
      post(`/api/v1/batches/${batchId}/damage`, { quantityBase: quantity, reason, type }),

    takeOut: async (items, reason, type) =>
      post('/api/v1/batches/take-out', { items, reason, type }),

    getAdjustments: async (filters) =>
      get(`/api/v1/batches/adjustments${qs(filters)}`),

    reverseAdjustment: async (id) =>
      post(`/api/v1/batches/adjustments/${id}/reverse`, {}),
  },

  // ════════════════════════════════════════
  //  CASH DROPS
  // ════════════════════════════════════════

  cashDrops: {
    create: async (amount, reason) =>
      post('/api/v1/expenses/cash-drops', { amount, reason }),

    getByShift: async (shiftId) =>
      get(`/api/v1/expenses/cash-drops?shiftId=${shiftId}`),
  },

  // ════════════════════════════════════════
  //  CASH EXCHANGES
  // ════════════════════════════════════════

  cashExchanges: {
    getAll: async (filters) =>
      get(`/api/v1/cash-exchanges${qs(filters)}`),

    getById: async (id) =>
      get(`/api/v1/cash-exchanges/${id}`),

    create: async (exchangeData) =>
      post('/api/v1/cash-exchanges', exchangeData),

    getValidationSettings: async () =>
      get('/api/v1/cash-exchanges/settings/validation'),

    getTransferUse: async (number, bank) =>
      get(`/api/v1/cash-exchanges/transfer?number=${encodeURIComponent(number)}&bank=${encodeURIComponent(bank)}`),

    validateCashAvailability: async (data) =>
      ask('POST', '/api/v1/cash-exchanges/validate/cash-availability', data),
  },

  // ════════════════════════════════════════
  //  TRANSACTIONS (POS)
  // ════════════════════════════════════════

  transactions: {
    create:     async (transactionData) => post('/api/v1/transactions/sale', transactionData),
    getAll:     async (filters)         => get(`/api/v1/transactions${qs(filters)}`),
    getById:    async (id)              => get(`/api/v1/transactions/${id}`),
    getByCart:  async (cartId)          => get(`/api/v1/transactions/by-cart/${encodeURIComponent(cartId)}`),

    void: async (id, reason, force = false) =>
      post(`/api/v1/transactions/${id}/void`, { reason, force }),

    findForReturn: async (text) => get(`/api/v1/transactions/for-return${qs({ q: text })}`),
    getForReturn:  async (id)   => get(`/api/v1/transactions/${id}/for-return`),

    createReturn: async (returnData) =>
      post('/api/v1/transactions/return', returnData),

    getSalesByProduct: async (filters) =>
      get(`/api/v1/transactions/by-product${qs(filters)}`),

    getDoubled:    async ()            => get('/api/v1/transactions/doubled'),
    cancelDoubled: async (pairs)       => post('/api/v1/transactions/doubled/cancel', { pairs }),
    setReal:       async (pairs, real) => post('/api/v1/transactions/doubled/real', { pairs, real }),
  },

  // ════════════════════════════════════════
  //  EXPENSES
  // ════════════════════════════════════════

  expenses: {
    getCategories:  async ()              => get('/api/v1/expenses/categories'),
    createCategory: async (name)          => post('/api/v1/expenses/categories', { name }),
    updateCategory: async (id, name)      => put(`/api/v1/expenses/categories/${id}`, { name }),
    deleteCategory: async (id)            => del(`/api/v1/expenses/categories/${id}`),
    getAll:         async (filters)       => get(`/api/v1/expenses${qs(filters)}`),
    create:         async (expenseData)   => post('/api/v1/expenses', expenseData),
    update:         async (id, data)      => put(`/api/v1/expenses/${id}`, data),
    delete:         async (id, reason)    => del(`/api/v1/expenses/${id}`, { reason }),
  },

  // ════════════════════════════════════════
  //  SHIFTS
  // ════════════════════════════════════════

  shifts: {
    open: async (openingAmount) =>
      post('/api/v1/shifts/open', { openingAmount }),

    getLastCash: async () =>
      get('/api/v1/shifts/last-cash'),

    getExpectedCash: async (shiftId) =>
      get(`/api/v1/shifts/${shiftId}/expected-cash`),

    close: async (shiftId, actualCash, notes) =>
      post(`/api/v1/shifts/${shiftId}/close`, { actualCash, notes }),

    forceClose: async (shiftId, actualCash, notes) =>
      post(`/api/v1/shifts/${shiftId}/force-close`, { actualCash, notes }),

    updateOpeningAmount: async (shiftId, openingAmount, reason) =>
      patch(`/api/v1/shifts/${shiftId}/opening-amount`, { openingAmount, reason }),

    getCurrent: async () => get('/api/v1/shifts/current'),

    getReport: async (shiftId) =>
      get(`/api/v1/shifts/${shiftId}/report`),

    getAll: async (filters) =>
      get(`/api/v1/shifts${qs(filters)}`),
  },

  // ════════════════════════════════════════
  //  HELD SALES
  // ════════════════════════════════════════

  held: {
    save: async (items, customerNote, cart) =>
      post('/api/v1/held-sales', { items, customerNote, cart }),

    getAll: async () =>
      get('/api/v1/held-sales'),

    delete: async (id) => del(`/api/v1/held-sales/${id}`),
  },

  // ════════════════════════════════════════
  //  REPORTS
  // ════════════════════════════════════════

  reports: {
    getProfit: async (from, to) =>
      get(`/api/v1/reports/profit${qs({ from, to })}`),

    getDay: async (date) =>
      get(`/api/v1/reports/day${qs({ date })}`),

    deadCapital: async (days) =>
      get(`/api/v1/reports/dead-capital?days=${days || 90}`),

    inventoryValuation: async (filters) =>
      get(`/api/v1/reports/inventory-valuation${qs(filters)}`),

    purchaseReport: async (startDate, endDate, supplierId, paymentStatus) =>
      get(`/api/v1/reports/purchase-report${qs({
        start_date: startDate, end_date: endDate, supplier_id: supplierId, payment_status: paymentStatus,
      })}`),

    stockCheck: async (days) =>
      get(`/api/v1/reports/stock-check${qs({ days })}`),

    stockCheckOf: async (productId, days) =>
      get(`/api/v1/reports/stock-check/${productId}${qs({ days })}`),

    stockRecords: async (productId, kind, page) =>
      get(`/api/v1/reports/stock-check/${productId}/records${qs({ kind, page })}`),

    productMovements: async (productId) =>
      get(`/api/v1/reports/product-movements/${productId}`),
  },

  // ════════════════════════════════════════
  //  DASHBOARD
  // ════════════════════════════════════════

  dashboard: {
    getToday: async () =>
      get('/api/v1/reports/today'),
  },

  // ════════════════════════════════════════
  //  AUDIT LOGS
  // ════════════════════════════════════════

  audit: {
    getAll: async (filters) =>
      get(`/api/v1/audit${qs(filters)}`),
    getProductHistory: async (productId) =>
      get(`/api/v1/audit/product/${productId}`),
  },

  // ════════════════════════════════════════
  //  SETTINGS
  // ════════════════════════════════════════

  settings: {
    get: async (key) => {
      const result = await get(`/api/v1/settings/${encodeURIComponent(key)}`);
      return result?.value ?? null;
    },

    getAll: async () =>
      get('/api/v1/settings'),

    set: async (key, value) => put(`/api/v1/settings/${encodeURIComponent(key)}`, { value }),
  },

  // ════════════════════════════════════════
  //  BACKUP & RESTORE
  // ════════════════════════════════════════

  backup: {
    create:  async ()         => send('POST', '/api/v1/backups', {}),
    list:    async ()         => get('/api/v1/backups'),
    restore: async (filename) => send('POST', '/api/v1/backups/restore', { filename }),
    saveAs:          onServerOnly('Backup files can only be saved elsewhere on the server device'),
    restoreFromFile: onServerOnly('A backup file can only be opened on the server device'),
  },

  // ════════════════════════════════════════
  //  COPIES OF THE DATA ON OTHER COMPUTERS AND DISKS
  // ════════════════════════════════════════

  copies: {
    getPlaces: async () => get('/api/v1/copies'),
    remove: async (id) => del(`/api/v1/copies/${id}`),
    saveOutside: onServerOnly('This can only be done on the main computer'),
    /** The copy on this computer. It is kept by the main process, whoever is logged in (copy-keeper.ts). */
    getHere: async () => ipcRenderer.invoke('copy:here'),
    keepHere: async () => {
      const { id } = await send('POST', '/api/v1/copies', await ipcRenderer.invoke('copy:prepare'));
      return ipcRenderer.invoke('copy:start', id);
    },
    refreshHere: async () => ipcRenderer.invoke('copy:refresh'),
    stopHere: async (id) => {
      await del(`/api/v1/copies/${id}`).catch((err) => { if (err.statusCode !== 404) throw err; }); // only an administrator
      return ipcRenderer.invoke('copy:stop');
    },
    /** Without the main computer: this one takes its place, and the app starts again. */
    takeOver: async (username, password) => {
      const result = await ipcRenderer.invoke('copy:takeOver', username, password);
      if (!result.success) throw new Error(result.error);
    },
  },

  // ════════════════════════════════════════
  //  SUPPLIERS
  // ════════════════════════════════════════

  suppliers: {
    getAll:  async (includeInactive) => get(`/api/v1/purchases/suppliers${includeInactive ? '?includeInactive=true' : ''}`),
    getById: async (id)              => get(`/api/v1/purchases/suppliers/${id}`),
    create:  async (data)            => post('/api/v1/purchases/suppliers', data),
    update:  async (id, data)        => put(`/api/v1/purchases/suppliers/${id}`, data),
    delete:  async (id)              => del(`/api/v1/purchases/suppliers/${id}`),
    getDebts:        async ()                        => get('/api/v1/purchases/suppliers/debts'),
    getDuePayments:  async ()                        => get('/api/v1/purchases/suppliers/due-payments'),
    getOpenInvoices: async (supplierId)              => get(`/api/v1/purchases/suppliers/${supplierId ?? 'none'}/open-invoices`),
    getPayments:     async (supplierId, page, limit) => get(`/api/v1/purchases/suppliers/${supplierId ?? 'none'}/payments${qs({ page, limit })}`),
    getDrawers:      async ()                        => get('/api/v1/purchases/suppliers/drawers'),
    pay:             async (data)                    => post('/api/v1/purchases/suppliers/payments', data),
    undoPayment:     async (paymentId)               => post(`/api/v1/purchases/suppliers/payments/${paymentId}/undo`, {}),
  },

  // ════════════════════════════════════════
  //  PURCHASES
  // ════════════════════════════════════════

  purchases: {
    getAll:              async (filters)                   => get(`/api/v1/purchases${qs(filters)}`),
    getById:             async (id)                        => get(`/api/v1/purchases/${id}`),
    getItems:            async (purchaseId)                => get(`/api/v1/purchases/${purchaseId}/items`),
    getPayments:         async (purchaseId)                => get(`/api/v1/purchases/${purchaseId}/payments`),
    create:              async (data)                      => post('/api/v1/purchases', data),
    update:              async (id, data)                  => put(`/api/v1/purchases/${id}`, data),
    delete:              async (id, force)                 => del(`/api/v1/purchases/${id}${force ? '?force=true' : ''}`),
    addItems:            async (purchaseId, data)          => post(`/api/v1/purchases/${purchaseId}/items`, data),
    markPaymentPaid:     async (paymentId, paymentMethod, referenceNumber, paidAmount, adjustmentStrategy) =>
      post(`/api/v1/purchases/payments/${paymentId}/pay`, { payment_method: paymentMethod, reference_number: referenceNumber, paid_amount: paidAmount, adjustment_strategy: adjustmentStrategy }),
    updatePaymentSchedule:  async (purchaseId, payments)   => put(`/api/v1/purchases/${purchaseId}/schedule`, { payments }),
    replaceUnpaidSchedule:  async (purchaseId, payments)   => put(`/api/v1/purchases/${purchaseId}/schedule/replace`, { payments }),
    getAgingPayments:       async ()                       => get('/api/v1/purchases/aging'),
    getOverdueSummary:      async ()                       => get('/api/v1/purchases/overdue-summary'),
    getUpcomingPayments:    async ()                       => get('/api/v1/purchases/upcoming-payments'),
    getUpcomingSummary:     async ()                       => get('/api/v1/purchases/upcoming-summary'),
    getPendingItems:        async (purchaseId)             => get(`/api/v1/purchases/${purchaseId}/pending-items`),
    completePendingItem:    async (pendingItemId, itemData) => post(`/api/v1/purchases/pending-items/${pendingItemId}/complete`, itemData),
    deletePendingItem:      async (pendingItemId)          => del(`/api/v1/purchases/pending-items/${pendingItemId}`),
    updatePendingItem:      async (pendingItemId, rawData, notes) => put(`/api/v1/purchases/pending-items/${pendingItemId}`, { rawData, notes }),
    updatePayment:          async (paymentId, data)        => put(`/api/v1/purchases/payments/${paymentId}`, data),
    unmarkPaymentPaid:      async (paymentId)              => post(`/api/v1/purchases/payments/${paymentId}/unpay`, {}),
    deletePayment:          async (paymentId)              => del(`/api/v1/purchases/payments/${paymentId}`),
    updateItem:             async (itemId, data)           => put(`/api/v1/purchases/items/${itemId}`, data),
    deleteItem:             async (itemId)                 => del(`/api/v1/purchases/items/${itemId}`),
    merge:                  async (targetId, sourceIds)    => post(`/api/v1/purchases/${targetId}/merge`, { sourceIds }),
    getAllPendingItems:     async (filters)                => get(`/api/v1/purchases/pending-items${qs(filters)}`),
    getProductsBySupplier:  async (supplierId, filters)    => get(`/api/v1/purchases/suppliers/${supplierId}/products${qs(filters)}`),
    getSuppliersByProduct:  async (productId, page, limit) => get(`/api/v1/purchases/products/${productId}/suppliers${qs({ page, limit })}`),
    getProductHistory:      async (productId, filters)     => get(`/api/v1/purchases/products/${productId}/history${qs(filters)}`),
    matchContext:           async (productIds, supplierId) => ask('POST', '/api/v1/purchases/match-context', { product_ids: productIds, supplier_id: supplierId }),
  },

  // ════════════════════════════════════════
  //  PURCHASE ORDERS
  // ════════════════════════════════════════

  purchaseOrders: {
    list:           async (filters)     => get(`/api/v1/purchase-orders${qs(filters)}`),
    getById:        async (id)          => get(`/api/v1/purchase-orders/${id}`),
  },

  // ════════════════════════════════════════
  //  ORDER LIST: WHAT IS NEEDED
  // ════════════════════════════════════════

  orderList: {
    getAll:     async ()           => get('/api/v1/order-list'),
    getToBuy:   async (days)       => get(`/api/v1/order-list/to-buy${qs({ days })}`),
    getLow:     async ()           => get('/api/v1/order-list/low'),
    getArrived: async (filters)    => get(`/api/v1/order-list/arrived${qs(filters)}`),
    add:        async (input)      => post('/api/v1/order-list', input),
    addMany:    async (items)      => post('/api/v1/order-list/many', { items }),
    update:     async (id, change) => put(`/api/v1/order-list/${id}`, change),
    remove:     async (id)         => del(`/api/v1/order-list/${id}`),
    restore:    async (id)         => post(`/api/v1/order-list/${id}/restore`, {}),
  },

  // ════════════════════════════════════════
  //  RECURRING EXPENSES
  // ════════════════════════════════════════

  recurringExpenses: {
    getAll:       async ()         => get('/api/v1/recurring-expenses'),
    create:       async (data)     => post('/api/v1/recurring-expenses', data),
    update:       async (id, data) => put(`/api/v1/recurring-expenses/${id}`, data),
    delete:       async (id)       => del(`/api/v1/recurring-expenses/${id}`),
    toggleActive: async (id)       => patch(`/api/v1/recurring-expenses/${id}/toggle`, {}),
    preview:      async ()         => get('/api/v1/recurring-expenses/preview'),
    generate:     async (itemIds)  => post('/api/v1/recurring-expenses/generate', { itemIds }),
  },

  // ════════════════════════════════════════
  //  CYCLE COUNTS
  // ════════════════════════════════════════

  cycleCounts: {
    getAll:      async ()               => get('/api/v1/cycle-counts'),
    getProducts: async ()               => get('/api/v1/cycle-counts/products'),
    getById:     async (id)             => get(`/api/v1/cycle-counts/${id}`),
    create:      async (data)           => post('/api/v1/cycle-counts', data),
    start:       async (id, productIds) => post(`/api/v1/cycle-counts/${id}/start`, { productIds }),
    addProducts: async (id, productIds) => post(`/api/v1/cycle-counts/${id}/products`, { productIds }),
    recordCount: async (itemId, counted_quantity, entry) => post(`/api/v1/cycle-counts/items/${itemId}`, { ...entry, counted_quantity }),
    confirmCount: async (itemId, counted_quantity, entry) => post(`/api/v1/cycle-counts/items/${itemId}/confirm`, { ...entry, counted_quantity }),
    clearCount:  async (itemId)         => post(`/api/v1/cycle-counts/items/${itemId}/clear`),
    complete:    async (id, how)        => post(`/api/v1/cycle-counts/${id}/complete`, how),
    cancel:      async (id)             => post(`/api/v1/cycle-counts/${id}/cancel`),
    reopen:      async (id)             => post(`/api/v1/cycle-counts/${id}/reopen`),
    startDaily:  async (name)           => post('/api/v1/cycle-counts/daily', { name }),
    removeItem:  async (itemId)         => { await del(`/api/v1/cycle-counts/items/${itemId}`); },
    addToEarlier: async (itemId)        => post(`/api/v1/cycle-counts/items/${itemId}/add-to-earlier`),
    correct:     async (itemId, quantity) => post(`/api/v1/cycle-counts/items/${itemId}/correct`, { quantity }),
    assign:      async (id, to)         => post(`/api/v1/cycle-counts/${id}/assign`, { to }),
  },

  // Full counts, cut into parts
  countRounds: {
    getAll:      async ()               => get('/api/v1/count-rounds'),
    getById:     async (id)             => get(`/api/v1/count-rounds/${id}`),
    getPart:     async (partId)         => get(`/api/v1/count-rounds/parts/${partId}`),
    getItems:    async (id)             => get(`/api/v1/count-rounds/${id}/items`),
    create:      async (data)           => post('/api/v1/count-rounds', data),
    change:      async (id, data)       => put(`/api/v1/count-rounds/${id}`, data),
    openPart:    async (id, partId)     => post(`/api/v1/count-rounds/${id}/open-part`, { partId }),
    walk:        async (id)             => post(`/api/v1/count-rounds/${id}/walk`),
    countAgain:  async (partId, again)  => { await post(`/api/v1/count-rounds/parts/${partId}/again`, { again }); },
    setAbsent:   async (id, productIds, absent) => post(`/api/v1/count-rounds/${id}/absent`, { productIds, absent }),
    lookAgain:   async (id, productIds, again)  => post(`/api/v1/count-rounds/${id}/look-again`, { productIds, again }),
    finish:      async (id)             => post(`/api/v1/count-rounds/${id}/finish`),
    reopen:      async (id)             => post(`/api/v1/count-rounds/${id}/reopen`),
  },

  // ════════════════════════════════════════
  //  APP INFO
  // ════════════════════════════════════════

  app: {
    info: async () =>
      get('/api/v1/app'),

    restart: () => {
      return ipcRenderer.invoke('app:restart');
    },
  },

  // ════════════════════════════════════════
  //  DEVICE CONFIG (LAN multi-client)
  // ════════════════════════════════════════

  device: {
    getConfig: async () => {
      // In client mode, device config is managed via Electron IPC (not REST)
      return ipcRenderer.invoke('device:getConfig');
    },

    saveConfig: async (config) => {
      const result = await ipcRenderer.invoke('device:saveConfig', config);
      if (!result.success) throw new Error(result.error);
      return result;
    },

    getMainStatus: onServerOnly('This can only be changed on the main computer'),
    makeReachable: onServerOnly('This can only be changed on the main computer'),
    setAutostart: onServerOnly('This can only be changed on the main computer'),
  },

  // ════════════════════════════════════════
  //  CONNECTION TO THE SERVER
  // ════════════════════════════════════════

  connection: {
    /** Called with false and the reason when the server is lost, with true when it is back. Returns how to stop. */
    onChange: (callback) => {
      connectionListeners.add(callback);
      callback(!comingBack, comingBack ? reason : null);
      firstLook ??= serverAnswers();
      lookingAround ??= setInterval(() => { void serverAnswers(); }, LOOK_EVERY_MS);
      return () => connectionListeners.delete(callback);
    },
    /** Called with what was changed, or with null after the connection was lost. Returns how to stop. */
    onChanges: (callback) => {
      changeListeners.add(callback);
      listening ??= listen();
      return () => { changeListeners.delete(callback); if (changeListeners.size === 0) stream.abort(); };
    },
    getDevices: async () => get('/api/v1/live/devices'),
    /** How far the clock of the main device is ahead of this one, in milliseconds. */
    getClockOffset: async () => clockOffset,
    getClockDoubt: async () => get('/api/v1/live/clock'),
    confirmClock: async () => post('/api/v1/live/clock/confirm'),
    openClock: async () => ipcRenderer.invoke('clock:open'),
  },

  // ════════════════════════════════════════
  //  LAN DISCOVERY
  // ════════════════════════════════════════

  discovery: {
    scan: () => {
      return ipcRenderer.invoke('discovery:scan');
    },
  },

  // ════════════════════════════════════════
  //  PDF PARSING (not available in client mode)
  // ════════════════════════════════════════

  pdf: {
    parsePython: onServerOnly('PDF parsing is only available on the server device'),
    // This computer writes the file, not the server.
    save: async (html, name) => ipcRenderer.invoke('pdf:save', html, name),
    openWhatsApp: async () => ipcRenderer.invoke('whatsapp:open'),
  },

  // The printer belongs to this computer, not to the server.
  receiptPrinter: {
    getChoice: async () => ipcRenderer.invoke('receipt:getPrinter'),
    getPrinters: async () => ipcRenderer.invoke('receipt:listPrinters'),
    save: async (choice) => ipcRenderer.invoke('receipt:savePrinter', choice),
    print: async (html, printer, paper, byHand) => ipcRenderer.invoke('receipt:print', html, printer, paper, byHand),
  },

  /** Practice mode: an invented pharmacy, in a window of its own. */
  practice: {
    /** Is this the window with the invented pharmacy? */
    isOn: () => process.argv.includes('--practice-room'),
    isOffered: () => process.argv.includes('--offers-practice'),
    start: async (language, theme) => ipcRenderer.invoke('practice:start', language, theme),
    enter: async (role) => ipcRenderer.invoke('practice:enter', role),
    getDone: async () => ipcRenderer.invoke('practice:getDone'),
    tick: async (task, isDone) => ipcRenderer.invoke('practice:tick', task, isDone),
    onDone: (callback) => {
      const listener = (_event, task) => callback(task);
      ipcRenderer.on('practice:done', listener);
      return () => ipcRenderer.removeListener('practice:done', listener);
    },
    restart: async () => ipcRenderer.invoke('practice:restart'),
    close: async () => ipcRenderer.invoke('practice:close'),
  },

  windowBar: {
    isOurs: () => process.argv.includes('--own-window-bar'),
    act: async (action) => ipcRenderer.invoke('window:act', action),
    setColors: async (color, symbolColor) => ipcRenderer.invoke('window:colors', color, symbolColor),
  },

  // ════════════════════════════════════════
  //  STARTUP NOTIFICATIONS
  // ════════════════════════════════════════

  notifyReady: () => {},
  // Shown on the server itself.
  onStartupRecurringGenerated: () => () => {},
}));

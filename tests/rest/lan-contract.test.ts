/**
 * LAN client contract.
 *
 * The renderer is the same code on every device, but `window.api` comes from
 * preload.js (IPC) on the server and from preload-rest.js (HTTP) on a LAN
 * client. Nothing else ties the two bridges and the REST routes together, so a
 * renamed route or a method added to only one bridge breaks LAN mode silently.
 *
 * This loads both real bridges, records what each client method requests, and
 * resolves it against the real Express app with Express's own matcher.
 */

import * as fs from 'fs';
import * as path from 'path';
import * as vm from 'vm';
import { createRestTestContext, type RestTestContext } from './helpers/rest-client';

// ─── Known gaps ──────────────────────────────────────────────────────────────
// Broken today, listed so that anything NEW fails. Remove entries as they are fixed.

const KNOWN_MISSING_METHODS: string[] = [
  'transactions.getSalesByProduct',
  'shifts.forceClose',
  'shifts.updateOpeningAmount',
  'reports.purchaseReport',
  'reports.inventoryReconciliation',
  'backup.saveAs',
  'backup.restoreFromFile',
  'backup.restartAutoBackupTimer',
  'purchases.getSuppliersByProduct',
];
const KNOWN_BROKEN_CALLS: string[] = [
  'cashExchanges.getValidationSettings',
  'cashExchanges.updateValidationSettings',
  'cashExchanges.validateCashAvailability',
  'recurringExpenses.toggleActive',
  'recurringExpenses.preview',
];
const KNOWN_UNREACHABLE_ROUTES: string[] = ['GET /by-product'];

// ─── Bridges ─────────────────────────────────────────────────────────────────

type Api = Record<string, Record<string, (...args: unknown[]) => Promise<unknown>>>;
interface Call { method: string; path: string }

function loadBridge(file: string): { api: Api; calls: Call[] } {
  const calls: Call[] = [];
  let api: Api = {};
  const electron = {
    contextBridge: { exposeInMainWorld: (_name: string, value: Api) => { api = value; } },
    ipcRenderer: { invoke: async () => ({}), on() {}, once() {}, send() {}, removeListener() {} },
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../../src/main', file), 'utf8'), {
    require: (name: string) => (name === 'electron' ? electron : {}),
    process: { argv: [] },
    console: { log() {}, warn() {}, error() {} },
    URLSearchParams, encodeURIComponent, setTimeout, clearTimeout,
    fetch: async (url: string, init: { method: string }) => {
      calls.push({ method: init.method, path: new URL(url).pathname });
      return { ok: true, status: 200, json: async () => ({ data: {} }) };
    },
  });
  return { api, calls };
}

function methodsOf(api: Api): string[] {
  return Object.entries(api).flatMap(([ns, group]) =>
    typeof group === 'object' ? Object.keys(group).map(m => `${ns}.${m}`) : [ns]);
}

// ─── Express route table ─────────────────────────────────────────────────────

interface Layer {
  match(path: string): boolean;
  params: Record<string, string>;
  path: string;
  route?: { path: string; methods: Record<string, boolean> };
  handle?: { stack?: Layer[] };
}

/** The route Express would run for this request, or undefined for a 404. */
function resolve(stack: Layer[], method: string, url: string): { layer: Layer; params: Record<string, string> } | undefined {
  for (const layer of stack) {
    if (!layer.match(url)) continue;
    if (layer.route) {
      if (layer.route.methods[method.toLowerCase()]) return { layer, params: { ...layer.params } };
    } else if (layer.handle?.stack) {
      const hit = resolve(layer.handle.stack, method, url.slice(layer.path.length) || '/');
      if (hit) return hit;
    }
  }
  return undefined;
}

function* routersIn(stack: Layer[]): Generator<Layer[]> {
  yield stack;
  for (const layer of stack) if (!layer.route && layer.handle?.stack) yield* routersIn(layer.handle.stack);
}

// ─── Tests ───────────────────────────────────────────────────────────────────

const ARG = 7; // what every client method is called with

describe('LAN client contract', () => {
  let ctx: RestTestContext;
  let stack: Layer[];
  const ipc = loadBridge('preload.js');
  const rest = loadBridge('preload-rest.js');

  beforeAll(async () => {
    ctx = await createRestTestContext();
    stack = (ctx.app as unknown as { router: { stack: Layer[] } }).router.stack;
  });
  afterAll(() => ctx.destroy());

  it('offers every method the desktop bridge has', () => {
    const offered = new Set(methodsOf(rest.api));
    const missing = methodsOf(ipc.api).filter(m => !offered.has(m));
    expect(missing.sort()).toEqual([...KNOWN_MISSING_METHODS].sort());
  });

  it('has no method the desktop bridge lacks', () => {
    const desktop = new Set(methodsOf(ipc.api));
    expect(methodsOf(rest.api).filter(m => !desktop.has(m))).toEqual([]);
  });

  it('calls only routes that exist, and reaches the one it means', async () => {
    const broken: string[] = [];
    for (const [ns, group] of Object.entries(rest.api)) {
      if (typeof group !== 'object') continue;
      for (const [name, fn] of Object.entries(group)) {
        if (typeof fn !== 'function') continue;
        rest.calls.length = 0;
        try { await fn(ARG, ARG, ARG, ARG); } catch { /* only the request matters here */ }
        for (const call of rest.calls) {
          const hit = resolve(stack, call.method, call.path);
          // A captured parameter that is not the argument means a literal
          // segment ("validation-settings") was taken for an id.
          if (!hit || Object.values(hit.params).some(v => v !== String(ARG))) broken.push(`${ns}.${name}`);
        }
      }
    }
    expect([...new Set(broken)].sort()).toEqual([...KNOWN_BROKEN_CALLS].sort());
  });

  it('has no route hidden behind an earlier one', () => {
    const hidden: string[] = [];
    for (const router of routersIn(stack)) {
      for (const layer of router) {
        if (!layer.route) continue;
        const sample = layer.route.path.replace(/:[A-Za-z]+/g, String(ARG));
        for (const method of Object.keys(layer.route.methods)) {
          if (resolve(router, method, sample)?.layer !== layer) hidden.push(`${method.toUpperCase()} ${layer.route.path}`);
        }
      }
    }
    expect(hidden.sort()).toEqual([...KNOWN_UNREACHABLE_ROUTES].sort());
  });
});

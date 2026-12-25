/**
 * The two real `window.api` bridges, connected to real services: preload.js
 * through the IPC handlers, as in the server's own window, and preload-rest.js
 * through HTTP, as on a LAN client.
 */
import * as fs from 'fs';
import type { AddressInfo } from 'net';
import * as path from 'path';
import * as vm from 'vm';
import type { IpcMain } from 'electron';
import type { ServiceContainer } from '@core/services/index';
import { withErrors } from '@/api/bridge';
import type { PharmaSysApi } from '@/api/types';
import { registerAllHandlers, type WindowSession } from '@transport/ipc/register';
import { createApp } from '@transport/rest/server';

interface Options {
  /** Electron's main process. */
  invoke?: (channel: string, ...args: any[]) => Promise<unknown>;
  serverId?: string;
  fetch?: typeof fetch;
  serverUrl?: string;
  /** Pauses between two attempts are this many times shorter. */
  hurry?: number;
  clock?: Pick<typeof Date, 'now'>;
}

/** What Electron does to errors between a preload script and the page: only the message arrives. */
function throughElectron<Part extends object>(part: Part): Part {
  return Object.fromEntries(Object.entries(part).map(([name, member]) => [
    name,
    typeof member !== 'function' ? throughElectron(member) : (...args: unknown[]) => {
      const answer = member(...args);
      return typeof answer?.then === 'function' ? answer.catch((err: Error) => { throw new Error(err.message); }) : answer;
    },
  ])) as Part;
}

/** Run a preload script outside Electron and return what it exposes. */
export function loadBridge(file: 'preload.js' | 'preload-rest.js', options: Options = {}) {
  let api = {} as PharmaSysApi;
  const electron = {
    contextBridge: { exposeInMainWorld: (_name: string, value: PharmaSysApi) => { api = withErrors(throughElectron(value)); } },
    ipcRenderer: {
      invoke: options.invoke ?? (async () => ({})),
      send() {},
      on() {},
      once() {},
      removeListener() {},
    },
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../../../src/main', file), 'utf8'), {
    require: (name: string) => (name === 'electron' ? electron : {}),
    process: { argv: options.serverUrl ? [`--server-url=${options.serverUrl}`, `--server-id=${options.serverId ?? ''}`] : [] },
    console: { log() {}, warn() {}, error() {} },
    TextDecoder, URL, URLSearchParams, encodeURIComponent, clearTimeout, clearInterval, AbortController, AbortSignal, crypto,
    // A till looks for a server that is away for ever; that doesn't keep the tests from ending.
    setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms / (options.hurry ?? 1)).unref(),
    setInterval: (fn: () => void, ms: number) => setInterval(fn, ms).unref(),
    Date: options.clock ?? Date,
    fetch: options.fetch ?? fetch,
  });
  return { api };
}

/** The server's own window. */
export function openDesktop(services: ServiceContainer) {
  const session: WindowSession = { login: null };
  const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>();
  const ipcMain = { handle: (channel: string, fn: () => unknown) => { handlers.set(channel, fn); } } as unknown as IpcMain;
  registerAllHandlers(ipcMain, services, session);
  const bridge = loadBridge('preload.js', {
    // Electron copies arguments and results between the processes.
    invoke: async (channel, ...args) => structuredClone(await handlers.get(channel)!({}, ...structuredClone(args))),
  });
  return { ...bridge, close: async () => {} };
}

/** A till on the network. */
export async function openLanClient(services: ServiceContainer, options: Pick<Options, 'fetch' | 'hurry' | 'clock' | 'invoke'> = {}, dataPath?: string) {
  const server = createApp(services, dataPath).listen(0, '127.0.0.1');
  await new Promise((resolve) => { server.once('listening', resolve); });
  const serverUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    ...loadBridge('preload-rest.js', { serverUrl, ...options }),
    serverUrl,
    close: () => new Promise<void>((resolve) => { server.close(() => resolve()); server.closeAllConnections(); }),
  };
}

/** Not a question to the server, or needs a person at its screen. */
export const OUTSIDE = [
  'app.restart', 'auth.onSessionExpired', 'backup.restoreFromFile', 'backup.saveAs', 'connection.getClockOffset', 'connection.onChange', 'connection.onChanges', 'connection.openClock',
  'copies.getHere', 'copies.keepHere', 'copies.refreshHere', 'copies.saveOutside', 'copies.stopHere', 'copies.takeOver',
  'device.getConfig', 'device.getMainStatus', 'device.makeReachable', 'device.saveConfig', 'device.setAutostart', 'discovery.scan', 'notifyReady', 'onStartupRecurringGenerated', 'pdf.openWhatsApp', 'pdf.parsePython', 'pdf.save',
  'practice.close', 'practice.enter', 'practice.getDone', 'practice.isOffered', 'practice.isOn', 'practice.onDone', 'practice.restart', 'practice.start', 'practice.tick',
  'receiptPrinter.getChoice', 'receiptPrinter.getPrinters', 'receiptPrinter.print', 'receiptPrinter.save',
  'windowBar.act', 'windowBar.isOurs', 'windowBar.setColors',
];

/** `namespace.method` for everything a bridge offers. */
export function methodsOf(api: PharmaSysApi): string[] {
  return Object.entries(api).flatMap(([ns, group]) =>
    typeof group === 'object' ? Object.keys(group).map((m) => `${ns}.${m}`) : [ns]);
}

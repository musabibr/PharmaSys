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
import type { UserPublic } from '@core/types/models';
import type { PharmaSysApi } from '@/api/types';
import { registerAllHandlers } from '@transport/ipc/register';
import { createApp } from '@transport/rest/server';

type Listener = (event: unknown, data: unknown) => void;
interface Options {
  invoke?: (channel: string, ...args: unknown[]) => Promise<unknown>;
  fetch?: typeof fetch;
  serverUrl?: string;
}

/** Run a preload script outside Electron and return what it exposes. */
export function loadBridge(file: 'preload.js' | 'preload-rest.js', options: Options = {}) {
  let api = {} as PharmaSysApi;
  const listeners = new Map<string, Set<Listener>>();
  const electron = {
    contextBridge: { exposeInMainWorld: (_name: string, value: PharmaSysApi) => { api = value; } },
    ipcRenderer: {
      invoke: options.invoke ?? (async () => ({})),
      send() {},
      on: (channel: string, fn: Listener) => { listeners.set(channel, (listeners.get(channel) ?? new Set()).add(fn)); },
      once() {},
      removeListener: (channel: string, fn: Listener) => { listeners.get(channel)?.delete(fn); },
    },
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../../../src/main', file), 'utf8'), {
    require: (name: string) => (name === 'electron' ? electron : {}),
    process: { argv: options.serverUrl ? [`--server-url=${options.serverUrl}`] : [] },
    console: { log() {}, warn() {}, error() {} },
    URLSearchParams, encodeURIComponent, setTimeout, clearTimeout, AbortSignal,
    fetch: options.fetch ?? fetch,
  });
  return {
    api,
    /** A message from the main process, as webContents.send() delivers it. */
    receive: (channel: string, data?: unknown) => listeners.get(channel)?.forEach((fn) => fn({}, data)),
  };
}

/** The server's own window. */
export function openDesktop(services: ServiceContainer) {
  let user: UserPublic | null = null;
  const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>();
  const ipcMain = { handle: (channel: string, fn: () => unknown) => { handlers.set(channel, fn); } } as unknown as IpcMain;
  registerAllHandlers(ipcMain, services, () => user, (u) => { user = u; });
  const bridge = loadBridge('preload.js', {
    // Electron copies arguments and results between the processes.
    invoke: async (channel, ...args) => structuredClone(await handlers.get(channel)!({}, ...structuredClone(args))),
  });
  return { ...bridge, getUser: () => user, setUser: (u: UserPublic | null) => { user = u; }, close: async () => {} };
}

/** A till on the network. */
export async function openLanClient(services: ServiceContainer) {
  const server = createApp(services).listen(0, '127.0.0.1');
  await new Promise((resolve) => { server.once('listening', resolve); });
  const serverUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    ...loadBridge('preload-rest.js', { serverUrl }),
    serverUrl,
    close: () => new Promise<void>((resolve) => { server.close(() => resolve()); server.closeAllConnections(); }),
  };
}

/** `namespace.method` for everything a bridge offers. */
export function methodsOf(api: PharmaSysApi): string[] {
  return Object.entries(api).flatMap(([ns, group]) =>
    typeof group === 'object' ? Object.keys(group).map((m) => `${ns}.${m}`) : [ns]);
}

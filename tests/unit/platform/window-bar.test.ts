/** Only the main window has a bar of its own. Windows refuses to colour the buttons of any other, which stopped the program. */
import { EventEmitter } from 'events';

const appEvents = new EventEmitter();
const handlers = new Map<string, (...args: unknown[]) => unknown>();
let sender: FakeWindow;

jest.mock('electron', () => ({
  app: appEvents,
  BrowserWindow: { fromWebContents: () => sender },
  ipcMain: { handle: (channel: string, fn: () => unknown) => { handlers.set(channel, fn); } },
  Menu: { setApplicationMenu: jest.fn(), buildFromTemplate: jest.fn() },
}));

class FakeWindow {
  zoom = 1;
  overlays: { height: number; color?: string }[] = [];
  webContents = Object.assign(new EventEmitter(), {
    getZoomFactor: () => this.zoom, setZoomFactor: (zoom: number) => { this.zoom = zoom; },
  });
  constructor(private readonly hasOverlay: boolean) { appEvents.emit('browser-window-created', {}, this); }
  isDestroyed() { return false; }
  setTitleBarOverlay(overlay: { height: number }) {
    if (!this.hasOverlay) throw new Error('Titlebar overlay is not enabled');
    this.overlays.push(overlay);
  }
}

const platform = process.platform;
let bar: typeof import('@platform/electron/window-bar');
beforeAll(() => {
  Object.defineProperty(process, 'platform', { value: 'win32' });
  bar = require('@platform/electron/window-bar');
  bar.registerWindowBar(false);
});
afterAll(() => { Object.defineProperty(process, 'platform', { value: platform }); });

it('leaves the activation window and the page of a PDF alone', () => {
  sender = new FakeWindow(false);
  expect(() => sender.webContents.emit('did-finish-load')).not.toThrow();
  expect(() => handlers.get('window:act')!({}, 'larger')).not.toThrow();
  expect(() => handlers.get('window:colors')!({}, 'rgb(1, 2, 3)', 'rgb(4, 5, 6)')).not.toThrow();
});

it('fits the buttons of the main window to its size and colours', () => {
  sender = new FakeWindow(true);
  bar.keepWindowBar(sender as never);
  sender.zoom = 1.25;
  sender.webContents.emit('did-finish-load');
  handlers.get('window:colors')!({}, 'rgb(255, 255, 255)', 'rgb(0, 0, 0)');
  expect(sender.overlays).toEqual([{ height: 40 }, { color: '#ffffff', symbolColor: '#000000', height: 40 }]);
});

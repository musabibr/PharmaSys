/**
 * The top edge of the window. On Windows the screens draw it, in the colours of
 * the program, and Windows only adds its three buttons. There is no menu bar:
 * its useful parts are in a small menu of the screens, and as keys.
 */
import { BrowserWindow, ipcMain, Menu, type BrowserWindowConstructorOptions, type MenuItemConstructorOptions, type WebContents } from 'electron';
import { hexColor, nextZoom, WINDOW_BAR_HEIGHT, type WindowAction } from '../../core/common/window-bar';

/** Elsewhere the window keeps the edge that the system gives it. */
const isDrawnByUs = process.platform === 'win32';

export const windowBar: { options: BrowserWindowConstructorOptions; arguments: string[] } = {
  options: isDrawnByUs
    ? { titleBarStyle: 'hidden', titleBarOverlay: { color: '#0a0f0d', symbolColor: '#a0a0a0', height: WINDOW_BAR_HEIGHT } }
    : { autoHideMenuBar: true },
  arguments: isDrawnByUs ? ['--own-window-bar'] : [],
};

/** The windows with these options. Windows refuses to change the buttons of any other: the activation screen, the page of a PDF. */
const withBar = new WeakSet<BrowserWindow>();

const percentOf = (contents: WebContents) => contents.getZoomFactor() * 100;

/** The buttons of Windows don't grow with the page, so they are told to. */
function fitButtons(win: BrowserWindow, colors: { color?: string; symbolColor?: string } = {}): void {
  if (!withBar.has(win) || win.isDestroyed()) return;
  win.setTitleBarOverlay({ ...colors, height: Math.round(WINDOW_BAR_HEIGHT * win.webContents.getZoomFactor()) });
}

function act(win: BrowserWindow, action: WindowAction): void {
  const contents = win.webContents;
  switch (action) {
    case 'larger': contents.setZoomFactor(nextZoom(percentOf(contents), 1) / 100); break;
    case 'smaller': contents.setZoomFactor(nextZoom(percentOf(contents), -1) / 100); break;
    case 'normal': contents.setZoomFactor(1); break;
    case 'fullscreen': win.setFullScreen(!win.isFullScreen()); break;
    case 'reload': contents.reload(); break;
    default: return;
  }
  fitButtons(win);
}

/** The keys that people know. Not Ctrl+W: one wrong key would close the program in the middle of a sale. */
function setKeys(isDev: boolean): void {
  const key = (label: string, accelerator: string, action: WindowAction): MenuItemConstructorOptions => ({
    label, accelerator, click: (_item, win) => { if (win) act(win as BrowserWindow, action); },
  });
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
        key('Larger', 'CmdOrCtrl+Plus', 'larger'), { ...key('Larger', 'CmdOrCtrl+=', 'larger'), visible: false },
        { ...key('Larger', 'CmdOrCtrl+numadd', 'larger'), visible: false },
        key('Smaller', 'CmdOrCtrl+-', 'smaller'), { ...key('Smaller', 'CmdOrCtrl+numsub', 'smaller'), visible: false },
        key('Normal size', 'CmdOrCtrl+0', 'normal'),
        key('Full screen', 'F11', 'fullscreen'),
        key('Load the screen again', 'CmdOrCtrl+R', 'reload'),
        ...(isDev ? [{ role: 'toggleDevTools' } as MenuItemConstructorOptions] : []),
      ],
    },
  ]));
}

/** For a window that was opened with `windowBar.options`. */
export function keepWindowBar(win: BrowserWindow): void {
  if (!isDrawnByUs) return;
  withBar.add(win);
  // The size chosen last time comes back with the page.
  win.webContents.on('did-finish-load', () => fitButtons(win));
}

export function registerWindowBar(isDev: boolean): void {
  setKeys(isDev);
  ipcMain.handle('window:act', (event, action: WindowAction) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (win) act(win, action);
  });
  ipcMain.handle('window:colors', (event, color: unknown, symbolColor: unknown) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const [back, front] = [hexColor(color), hexColor(symbolColor)];
    if (win && back && front) fitButtons(win, { color: back, symbolColor: front });
  });
}

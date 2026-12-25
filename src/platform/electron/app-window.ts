/** The window with the screens of the program: that of the shop, and that of practice mode. */
import { app, BrowserWindow, screen } from 'electron';
import * as fs from 'fs';
import * as path from 'path';
import { keepWindowBar, windowBar } from './window-bar';

const projectRoot = path.join(__dirname, '../../..');

export function newAppWindow({ title, preload, additionalArguments }: { title: string; preload: string; additionalArguments: string[] }): BrowserWindow {
  const isDev = !app.isPackaged;
  // Fit the screen's usable area: on a 1366×768 laptop a fixed 800px minimum
  // height put the bottom of the window (POS totals, pagination) below the taskbar.
  const work = screen.getPrimaryDisplay().workAreaSize;
  const opts: Electron.BrowserWindowConstructorOptions = {
    width: Math.min(1400, work.width), height: Math.min(900, work.height),
    minWidth: Math.min(1200, work.width), minHeight: Math.min(800, work.height),
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload,
      sandbox: true,
      spellcheck: false, // it would download its words from the internet, and knows no medicines
      additionalArguments: [...additionalArguments, ...windowBar.arguments],
      devTools: isDev,
    },
    title,
    backgroundColor: '#0a0f0d',
    show: false,
    ...windowBar.options,
  };
  const iconPath = path.join(projectRoot, 'build/icon.ico');
  if (fs.existsSync(iconPath)) opts.icon = iconPath;

  const win = new BrowserWindow(opts);
  keepWindowBar(win);

  // What goes wrong on a screen is kept with the other errors
  win.webContents.on('console-message', ({ level, message }) => {
    if (level === 'error' && /^(\[PharmaSys\]|Uncaught)/.test(message)) console.error('[Screen]', message);
  });
  win.webContents.on('render-process-gone', (_event, { reason }) => console.error('[Screen] stopped:', reason));

  win.once('ready-to-show', () => {
    win.show();
    // DevTools: use Ctrl+Shift+I manually if needed
    if (!isDev) win.maximize();
    // Explicitly focus the web contents after showing. On Electron/Windows the freshly
    // shown window sometimes does not route keyboard input to inputs (the "frozen login
    // field, fixed by minimize/maximize" bug) until webContents is focused.
    win.focus();
    win.webContents.focus();
  });
  // Re-assert web-contents focus when the window regains focus or is restored — otherwise
  // input fields can stay unresponsive after alt-tab / minimize-restore on Windows.
  win.on('focus', () => win.webContents.focus());
  win.on('restore', () => win.webContents.focus());
  return win;
}

/** Whatever a page tries: no other page and no second window. It may reload itself, which is the way out of the error page. */
export function keepPagesHere(): void {
  app.on('web-contents-created', (_event, contents) => {
    contents.on('will-navigate', (event, url) => { if (url !== contents.getURL()) event.preventDefault(); });
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  });
}

/** A page that becomes a PDF or goes to a printer, in a window that nobody sees and that has no bridge to the program. */
import { BrowserWindow, type WebContents } from 'electron';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

interface Options {
  /** The page can be measured. */
  javascript?: boolean;
  /** After so many milliseconds it is given up. */
  patience?: number;
}

export async function onHiddenPage<T>(html: string, work: (page: WebContents) => Promise<T>, { javascript = false, patience }: Options = {}): Promise<T> {
  const folder = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'pharmasys-page-'));
  const window = new BrowserWindow({ show: false, webPreferences: { javascript, nodeIntegration: false, contextIsolation: true, sandbox: true } });
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_resolve, reject) => {
    if (patience) timer = setTimeout(() => reject(new Error(`No answer within ${patience} ms`)), patience);
  });
  try {
    const file = path.join(folder, 'page.html');
    await fs.promises.writeFile(file, html, 'utf-8');
    return await Promise.race([window.loadFile(file).then(() => work(window.webContents)), late]);
  } finally {
    clearTimeout(timer);
    await fs.promises.rm(folder, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined);
    window.destroy(); // last, because the program may end with its last window
  }
}

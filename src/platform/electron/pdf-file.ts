/** Saves a page of the program as a PDF, where the user wants it. Works on every device: nothing of it concerns the server. */
import { app, BrowserWindow, dialog, ipcMain } from 'electron';
import * as fs from 'fs';
import * as path from 'path';
import { fileNameFrom } from '../../core/common/file-name';
import { onHiddenPage } from './hidden-page';

const LARGEST_PAGE = 5 * 1024 * 1024;

const toPdf = (html: string): Promise<Buffer> =>
  onHiddenPage(html, (page) => page.printToPDF({ pageSize: 'A4', printBackground: true, preferCSSPageSize: true }));

export function registerPdfSaving(): void {
  ipcMain.handle('pdf:save', async (event, html: unknown, name: unknown) => {
    if (typeof html !== 'string' || html.length > LARGEST_PAGE) return { failed: { message: 'The file could not be saved', code: 'VALIDATION_ERROR', statusCode: 400 } };
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win) return { saved: false };
    const { filePath, canceled } = await dialog.showSaveDialog(win, {
      defaultPath: path.join(app.getPath('documents'), `${fileNameFrom(String(name ?? ''))}.pdf`),
      filters: [{ name: 'PDF', extensions: ['pdf'] }],
    });
    win.webContents.focus(); // native dialog can leave inputs unresponsive until refocus
    if (canceled || !filePath) return { saved: false };
    try {
      await fs.promises.writeFile(filePath, await toPdf(html));
    } catch (err) {
      console.error('[PDF]', err);
      // Most often the old file is still open in another program.
      return { failed: { message: 'The file could not be saved. If it is open, close it and try again.', code: 'BUSINESS_RULE_ERROR', statusCode: 422 } };
    }
    return { saved: true, path: filePath };
  });
}

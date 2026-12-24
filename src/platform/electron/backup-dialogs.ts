/**
 * Backups to and from places outside the app, chosen in the system's own file
 * dialogs. Electron only: a LAN client has no access to the server's disk.
 */
import { BrowserWindow, dialog } from 'electron';
import * as fs from 'fs';
import * as path from 'path';
import type { IpcRouter } from '../../transport/ipc/ipc-router';
import type { ServiceContainer } from '../../core/services/index';
import { BusinessRuleError, ValidationError } from '../../core/types/errors';

const NAME = 'PharmaSys Backup';

function openWindow(): BrowserWindow {
  const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
  if (!win) throw new BusinessRuleError('No window available');
  return win;
}

export function registerBackupDialogs(router: IpcRouter, services: ServiceContainer, dataPath: string): void {
  const folder = path.join(dataPath, 'backups');

  router.handle('backup:saveAs', async (_user, source: string) => {
    if (path.dirname(path.resolve(source)) !== path.resolve(folder)) throw new ValidationError('Invalid backup source path');
    const win = openWindow();
    const { filePath, canceled } = await dialog.showSaveDialog(win, {
      title: 'Save Backup As',
      defaultPath: path.basename(source),
      filters: [{ name: NAME, extensions: [path.extname(source).slice(1) || 'bak'] }],
    });
    win.webContents.focus(); // native dialog can leave inputs unresponsive until refocus
    if (canceled || !filePath) return { success: false };
    try {
      await fs.promises.copyFile(source, filePath);
    } catch (err) {
      throw new BusinessRuleError(`Failed to save backup: ${(err as Error).message}`);
    }
    return { success: true, savedPath: filePath };
  }, { adminOnly: true });

  router.handle('backup:restoreFromFile', async (user) => {
    const win = openWindow();
    const { filePaths: [selected], canceled } = await dialog.showOpenDialog(win, {
      title: 'Select Backup File',
      filters: [{ name: NAME, extensions: ['bak', 'enc', 'sqlite'] }],
      properties: ['openFile'],
    });
    win.webContents.focus();
    if (canceled || !selected) return { success: false };

    // It joins the other backups only if it could be restored.
    await fs.promises.mkdir(folder, { recursive: true });
    const now = new Date().toISOString().replace(/[:.]/g, '-');
    const extension = path.extname(selected).toLowerCase();
    const name = `pharmasys-backup-${now}-imported${['.enc', '.sqlite'].includes(extension) ? extension : '.bak'}`;
    const copy = path.join(folder, `${name}.tmp`);
    try {
      await fs.promises.copyFile(selected, copy);
      await services.backup.restore(path.basename(copy), user!.id, name);
      await fs.promises.rename(copy, path.join(folder, name));
    } finally {
      await fs.promises.rm(copy, { force: true });
    }
    return { success: true, restartRequired: true };
  }, { adminOnly: true });
}

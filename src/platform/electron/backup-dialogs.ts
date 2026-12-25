/**
 * Backups to and from places outside the app, chosen in the system's own file
 * dialogs. Electron only: a LAN client has no access to the server's disk.
 */
import { BrowserWindow, dialog } from 'electron';
import * as fs from 'fs';
import * as path from 'path';
import type { IpcRouter } from '../../transport/ipc/ipc-router';
import type { ServiceContainer } from '../../core/services/index';
import { sha256 } from '../../core/repositories/sql/backup.repository';
import { nowLocal } from '../../core/common/dates';
import { BusinessRuleError, ValidationError } from '../../core/types/errors';

const NAME = 'PharmaSys Backup';

function openWindow(): BrowserWindow {
  const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
  if (!win) throw new BusinessRuleError('No window available');
  return win;
}

export function registerBackupDialogs(router: IpcRouter, services: ServiceContainer, dataPath: string): void {
  const folder = path.join(dataPath, 'backups');

  // The way out of the house: a stick or another disk. The window opens where the last copy went.
  router.handle('copies:saveOutside', async (user) => {
    const win = openWindow();
    const { outside } = await services.copies.getPlaces();
    const name = `PharmaSys ${nowLocal().slice(0, 16).replace(':', '-')}.bak`;
    const { filePath, canceled } = await dialog.showSaveDialog(win, {
      title: 'Save Backup As',
      defaultPath: outside && fs.existsSync(outside.folder) ? path.join(outside.folder, name) : name,
      filters: [{ name: NAME, extensions: ['bak'] }],
    });
    win.webContents.focus();
    if (canceled || !filePath) return { saved: null };

    const target = path.dirname(filePath);
    try {
      const copy = await services.copies.make();
      await fs.promises.copyFile(copy.path, filePath);
      const file = await fs.promises.open(filePath, 'r+');
      try { await file.sync(); } finally { await file.close(); } // before the stick is pulled out
      if (await sha256(filePath) !== copy.sha256) throw new Error('The file is damaged. Try another USB stick.');
    } catch (err) {
      throw new BusinessRuleError(`Failed to save backup: ${(err as Error).message}`);
    }
    if ((await fs.promises.stat(target)).dev === (await fs.promises.stat(dataPath)).dev) return { saved: filePath, sameDisk: true };
    await services.copies.savedOutside(target, user!.id);
    return { saved: filePath };
  }, { adminOnly: true });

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
      defaultPath: '.', // so Windows opens the folder that was used last, and not always Downloads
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

/**
 * Electron main process entry point.
 *
 * Responsibilities:
 *  - Boot the database (better-sqlite3)
 *  - Initialise repositories + services (ServiceContainer)
 *  - Register all IPC handlers
 *  - Create and manage the BrowserWindow (React frontend)
 *  - Serve the shop's other computers while this one is the main device
 */

import { app, BrowserWindow, ipcMain, dialog, powerSaveBlocker, screen, shell } from 'electron';
import * as path   from 'path';
import * as fs     from 'fs';
import * as os     from 'os';
import { execFile } from 'child_process';

import type { BaseRepository }   from '../../core/repositories/sql/base.repository';
import { registerBackupDialogs } from './backup-dialogs';
import { registerPdfSaving } from './pdf-file';
import { registerReceiptPrinting } from './receipt-printer';
import { keepWindowBar, registerWindowBar, windowBar } from './window-bar';
import { numberSetting }        from '../../core/common/number-settings';
import { MigrationRepository }  from '../../core/repositories/sql/migration.repository';
import { recoverDatabase, type Recovery } from '../../core/repositories/sql/database-file';
import { markCorrectionSeen, unseenCorrection } from '../../core/repositories/sql/migrations/past-records-correction';
import {
  backupFailedMessage, closingMessage, correctionFailedMessage, correctionMessage, firewallFailedMessage, firewallMessage,
  notConnectedMessage, recoveryMessage, replacedMessage, secondServerMessage, startFailedMessage, tookOverMessage,
  type Message,
} from './startup-messages';
import { LanServer }            from './lan-server';
import { CopyKeeper, readTookOver, type TookOver } from './copy-keeper';
import { keepErrors }           from './error-log';
import { createRepositories }   from '../../core/repositories/sql/index';
import { ServiceContainer }     from '../../core/services/index';
import { EventBus }             from '../../core/events/event-bus';
import { registerAllHandlers, type WindowSession } from '../../transport/ipc/register';
import { getLanIp, getAllLanIps } from '../../transport/rest/index';
import { discoverServers, type ServerInfo } from '../../transport/discovery';

// License system
import { decodeKey }                                        from '../../license/activation-key';
import { setLicensePath, loadLicense, validateLicense,
         createAndSaveLicense, deleteLicense }              from '../../license/local-license';
import { setMachineIdCachePath, getMachineId, getDisplayMachineId } from '../../license/machine-id';

// ─── Device Mode Types ───────────────────────────────────────────────────────

type DeviceMode = 'standalone' | 'server' | 'client';

interface DeviceConfig {
  mode: DeviceMode;
  serverHost: string;
  serverPort: number;
  /** The main device this one belongs to, wherever it is. Empty until it has answered once. */
  serverId: string;
  /** Its turn (identity.ts): the computer that it has replaced is not followed any more. */
  serverTurn: number;
}

// ─── App State ────────────────────────────────────────────────────────────────

// Never in an installed app, whatever it is started with: it would open the
// developer tools and load the screens from a local port.
const isDev = !app.isPackaged;
if (!isDev) process.env.NODE_ENV = 'production'; // unexpected errors are logged, not shown with their internals

// Resolves to project root whether running via tsx (src/platform/electron)
// or compiled (dist-ts/platform/electron) — both are 3 levels deep.
const projectRoot = path.join(__dirname, '../../..');

// app.getPath('userData') already resolves to %APPDATA%/PharmaSys (from productName)
// so we only append 'data', not 'PharmaSys/data'.
const dataPath = isDev
  ? path.join(projectRoot, 'data')
  : path.join(app.getPath('userData'), 'data');

// ─── Device Config ───────────────────────────────────────────────────────────

const configPath = path.join(dataPath, 'device-config.json');

/** What was saved or entered, with a default for anything unusable. */
function deviceConfigFrom(raw: Partial<DeviceConfig> | null): DeviceConfig {
  const port = Number(raw?.serverPort);
  return {
    mode: raw?.mode === 'server' || raw?.mode === 'client' ? raw.mode : 'standalone',
    serverHost: String(raw?.serverHost ?? '').trim(),
    serverPort: Number.isInteger(port) && port > 0 && port < 65536 ? port : 3001,
    serverId: String(raw?.serverId ?? ''),
    serverTurn: Number(raw?.serverTurn) || 0,
  };
}

function loadDeviceConfig(): DeviceConfig {
  try {
    return deviceConfigFrom(JSON.parse(fs.readFileSync(configPath, 'utf-8')));
  } catch {
    return deviceConfigFrom(null); // first start
  }
}

function saveDeviceConfig(config: DeviceConfig): void {
  fs.mkdirSync(dataPath, { recursive: true });
  fs.writeFileSync(`${configPath}.tmp`, JSON.stringify(config, null, 2));
  fs.renameSync(`${configPath}.tmp`, configPath);
}

const deviceConfig = loadDeviceConfig();

// CLI flags override config file
let deviceMode: DeviceMode =
  process.argv.includes('--server') ? 'server'
  : process.argv.includes('--client') ? 'client'
  : deviceConfig.mode;

let mainWindow:    BrowserWindow | null = null;
let services:      ServiceContainer | null = null; // null on a client, which has no data of its own
let isReconfiguringWindow = false; // Guard: prevent app.quit() during window recreation

const session: WindowSession = { login: null };

let baseRepo: BaseRepository | null = null;
let bus: EventBus | null = null;
let pendingRecovery: Recovery | null = null;
let correctionError: string | null = null;

const lanServer = new LanServer(dataPath);
let lanError: unknown = null;
let lanStart: Promise<void> = Promise.resolve(); // over when the others can connect, or never will
let tookOver: TookOver | null = null;
const copies = new CopyKeeper(dataPath, () => `http://${deviceConfig.serverHost}:${deviceConfig.serverPort}`);
const LOOK_FOR_SUCCESSOR_MS = 5 * 60_000;
let awake: number | null = null; // while others need this computer
let mayClose = false;

// ─── Database Initialisation ─────────────────────────────────────────────────

async function initDatabase(): Promise<ServiceContainer> {
  fs.mkdirSync(dataPath, { recursive: true });

  const dbFile = path.join(dataPath, 'pharmasys.db');

  pendingRecovery = await recoverDatabase(dbFile, path.join(dataPath, 'backups'));

  // ── Open database (better-sqlite3 creates the file if it doesn't exist) ──
  // WAL mode + foreign keys are set inside BaseRepository constructor.
  const repos = createRepositories(dbFile, dataPath);
  baseRepo = repos.base;

  // Run schema creation, migrations, seed data — safe to call on every startup
  ({ correctionError } = await new MigrationRepository(repos.base, dataPath).initialise(isDev));

  // Convert any old encrypted backups (.enc) to raw SQLite (.bak) while key exists
  try { repos.backup.migrateEncryptedBackups(); } catch (err) {
    console.warn('[Startup] Backup migration warning:', (err as Error).message);
  }

  bus = new EventBus();
  const svc = new ServiceContainer(repos, bus, dataPath);

  return svc;
}

// ─── Window Management ────────────────────────────────────────────────────────

function createWindow(): void {
  const iconPath = path.join(projectRoot, 'build/icon.ico');
  const isClient = deviceMode === 'client';

  // Client mode uses REST-based preload; standalone/server use IPC preload
  const preloadPath = isClient
    ? path.join(projectRoot, 'src/main/preload-rest.js')
    : path.join(projectRoot, 'src/main/preload.js');

  const additionalArguments = isClient
    ? [`--server-url=http://${deviceConfig.serverHost}:${deviceConfig.serverPort}`, `--server-id=${deviceConfig.serverId}`, `--server-turn=${deviceConfig.serverTurn}`, `--device-name=${os.hostname()}`]
    : [];

  // Fit the screen's usable area: on a 1366×768 laptop a fixed 800px minimum
  // height put the bottom of the window (POS totals, pagination) below the taskbar.
  const work = screen.getPrimaryDisplay().workAreaSize;
  const opts: Electron.BrowserWindowConstructorOptions = {
    width: Math.min(1400, work.width), height: Math.min(900, work.height),
    minWidth: Math.min(1200, work.width), minHeight: Math.min(800, work.height),
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: preloadPath,
      sandbox: true,
      additionalArguments: [...additionalArguments, ...windowBar.arguments],
      devTools: isDev,
    },
    title: isClient ? 'PharmaSys (Client)' : deviceMode === 'server' ? 'PharmaSys (Server)' : 'PharmaSys',
    backgroundColor: '#0a0f0d',
    show: false,
    ...windowBar.options,
  };

  if (fs.existsSync(iconPath)) opts.icon = iconPath;

  const win = new BrowserWindow(opts);
  mainWindow = win;
  keepWindowBar(win);

  const builtPage = path.join(projectRoot, 'dist-renderer/index.html');
  if (isDev && process.argv.includes('--dev')) {
    // npm run dev: wait for the Vite dev server, then load it
    const viteUrl = 'http://localhost:5173';
    const tryLoadVite = (retries: number): void => {
      if (win.isDestroyed()) return;
      win.loadURL(viteUrl).catch(() => {
        if (retries > 0) {
          setTimeout(() => tryLoadVite(retries - 1), 1000);
        } else if (!win.isDestroyed()) {
          console.warn('[Window] Vite dev server not available, using built files');
          win.loadFile(builtPage);
        }
      });
    };
    tryLoadVite(10); // retry for up to ~10 seconds
  } else {
    win.loadFile(builtPage);
  }

  // What goes wrong on a screen is kept with the other errors
  win.webContents.on('console-message', (_event, level, message) => {
    if (level === 3 && /^(\[PharmaSys\]|Uncaught)/.test(message)) console.error('[Screen]', message);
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
  win.on('close', (event) => {
    const devices = deviceMode === 'server' ? services?.live.devices ?? [] : [];
    if (mayClose || devices.length === 0) return;
    event.preventDefault();
    void askBeforeClosing(devices);
  });
  win.on('closed', () => {
    if (mainWindow !== win) return; // already replaced by another
    mainWindow = null;
    session.login = null;
  });
}

// ─── PDF Python Parser IPC ────────────────────────────────────────────────────

function registerPdfParseHandler(): void {
  ipcMain.handle('pdf:parsePython', async (_event, buffer: ArrayBuffer) => {
    // Write buffer to a temp file
    const tmpDir = path.join(dataPath, 'tmp');
    fs.mkdirSync(tmpDir, { recursive: true });
    const tmpFile = path.join(tmpDir, `pdf-${Date.now()}.pdf`);

    try {
      fs.writeFileSync(tmpFile, Buffer.from(buffer));

      // Resolve executable / script
      let cmd: string;
      let args: string[];

      if (isDev) {
        cmd = 'python';
        args = [path.join(projectRoot, 'scripts/pdf_invoice_parser.py'), tmpFile];
      } else {
        const exePath = path.join(process.resourcesPath!, 'pdf_invoice_parser.exe');
        if (!fs.existsSync(exePath)) {
          throw new Error('PDF parser not found. Please reinstall the application.');
        }
        cmd = exePath;
        args = [tmpFile];
      }

      // Spawn and collect output
      const result = await new Promise<string>((resolve, reject) => {
        execFile(cmd, args, {
          timeout: 60_000,
          maxBuffer: 10 * 1024 * 1024, // 10 MB
          env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
        }, (error, stdout, stderr) => {
          // If we got valid JSON, resolve it even if there was an error (graceful degradation)
          if (stdout && stdout.trim().startsWith('[')) {
            try {
              JSON.parse(stdout); // verify it's valid JSON
              if (error) {
                console.warn('[PDFParser] Process exited with error, but partial data was recovered:', error.message);
                if (stderr) console.warn('[PDFParser] Stderr:', stderr);
              }
              return resolve(stdout);
            } catch {
              // Not valid JSON, fall through to error handling
            }
          }

          if (error) {
            if ((error as any).code === 'ENOENT') {
              reject(new Error('Python is not installed or not in PATH.'));
            } else if ((error as any).killed) {
              reject(new Error('PDF parsing timed out (60s).'));
            } else {
              reject(new Error(stderr?.trim() || error.message));
            }
            return;
          }
          resolve(stdout);
        });
      });

      // Parse JSON
      try {
        return JSON.parse(result);
      } catch {
        throw new Error('PDF parser returned invalid data.');
      }
    } finally {
      // Clean up temp file
      try { fs.unlinkSync(tmpFile); } catch { /* ignore */ }
    }
  });
}

// ─── License Gate ────────────────────────────────────────────────────────────

function checkLicense(): { valid: boolean; reason?: string; daysRemaining?: number } {
  const license = loadLicense();
  if (!license) return { valid: false, reason: 'No license found. Please activate.' };
  const currentMachineId = getMachineId();
  const status = validateLicense(license, currentMachineId);
  if (!status.valid) {
    deleteLicense(); // Remove tampered/expired/wrong-device file
    return { valid: false, reason: status.reason };
  }
  return { valid: true, daysRemaining: status.daysRemaining };
}

function showActivationScreen(reason?: string): void {
  const iconPath = path.join(projectRoot, 'build/icon.ico');
  const licensePreload = path.join(projectRoot, 'src/main/license-preload.js');
  const htmlPath = path.join(__dirname, 'license-screen/not-activated.html');
  const displayId = getDisplayMachineId();

  const win = new BrowserWindow({
    width: 520, height: 580,
    resizable: false,
    maximizable: false,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: licensePreload,
      sandbox: true,
      devTools: isDev,
    },
    title: 'PharmaSys — Activation',
    backgroundColor: '#1e1e2e',
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
  });

  win.removeMenu();

  const params = new URLSearchParams();
  if (reason) params.set('reason', reason);
  params.set('machineId', displayId);
  win.loadFile(htmlPath, { search: params.toString() });

  // IPC: activate with key (device-independent), then bind to this machine
  const fullMachineId = getMachineId();
  ipcMain.handle('license:activate', async (_event, keyString: string) => {
    const result = decodeKey(keyString);
    if (!result.valid) {
      return { success: false, error: result.reason || 'Invalid key' };
    }

    // Create local license bound to this machine
    createAndSaveLicense(keyString, result.payload!.licenseDurationDays, fullMachineId);
    console.log(`[License] Activated — duration: ${result.payload!.licenseDurationDays === 0 ? 'forever' : result.payload!.licenseDurationDays + ' days'}`);

    // Boot main app, then close activation window
    // Guard: prevent app.quit() while transitioning windows
    isReconfiguringWindow = true;
    setTimeout(async () => {
      ipcMain.removeHandler('license:activate');
      ipcMain.removeHandler('license:getStatus');
      await startApp().catch(stopWithMessage);
      win.close();
      isReconfiguringWindow = false;
    }, 1500);

    return { success: true };
  });

  ipcMain.handle('license:getStatus', () => {
    return checkLicense();
  });

  win.on('closed', () => {
    ipcMain.removeHandler('license:activate');
    ipcMain.removeHandler('license:getStatus');
  });
}

/** Open the data on this computer and start everything that works on it. */
async function startServices(): Promise<void> {
  if (services) return;
  const svc = await initDatabase();

  // ── Auto-generate recurring expenses ───────────────────────────────
  let startupGeneratedCount = 0;
  const generationMode = await svc.settings.get('recurring_generation_mode') ?? 'startup';
  if (generationMode !== 'manual') {
    try {
      startupGeneratedCount = await svc.recurringExpense.generateForMissedDays(1);
      if (startupGeneratedCount > 0) console.log(`[Startup] Auto-generated ${startupGeneratedCount} recurring expense(s)`);
    } catch (err) {
      console.warn('[Startup] Failed to auto-generate recurring expenses:', (err as Error).message);
    }
  }

  tookOver = readTookOver(dataPath);
  if (tookOver) {
    bus!.emit('entity:mutated', {
      action: 'GO_ON_FROM_COPY', table: 'backups', recordId: null, userId: tookOver.user_id,
      newValues: { copy_from: tookOver.from, broken_computer: tookOver.main },
    });
  }

  if (startupGeneratedCount > 0) {
    ipcMain.once('app:ready', () => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('startup:recurringGenerated', { count: startupGeneratedCount });
      }
    });
  }

  const router = registerAllHandlers(ipcMain, svc, session);
  registerBackupDialogs(router, svc, dataPath);
  registerPdfParseHandler();
  // Portable copies unpack themselves to a new folder each time; Windows has to start the file they came in.
  const autostart = { path: process.env.PORTABLE_EXECUTABLE_FILE ?? process.execPath };
  router.handle('device:getMainStatus', async () => ({
    reachable: deviceMode !== 'server' || await lanServer.isReachable(),
    autostart: process.platform === 'win32' && !isDev ? app.getLoginItemSettings(autostart).openAtLogin : null,
  }), { adminOnly: true });
  router.handle('device:makeReachable', async () => lanServer.makeReachable(), { adminOnly: true });
  router.handle('device:setAutostart', async (_user, on: boolean) => {
    app.setLoginItemSettings({ ...autostart, openAtLogin: on === true });
    return app.getLoginItemSettings(autostart).openAtLogin;
  }, { adminOnly: true });

  // ── Auto-backup timer ──────────────────────────────────────────────
  let autoBackupTimer: ReturnType<typeof setTimeout> | null = null;
  let backupWarningShown = false;
  async function scheduleAutoBackup(failed = false): Promise<void> {
    if (autoBackupTimer) clearTimeout(autoBackupTimer);
    const hours = numberSetting('auto_backup_hours', await svc.settings.get('auto_backup_hours'));
    if (hours === 0) return; // turned off
    const interval = hours * 3_600_000;
    const wait = failed ? interval : await svc.backup.untilNextAutomatic(hours);
    autoBackupTimer = setTimeout(async () => {
      let error: unknown = null;
      try {
        const entry = await svc.backup.createAutomatic();
        console.log(`[AutoBackup] Created: ${entry.filename}`);
      } catch (err) {
        error = err;
        console.error('[AutoBackup] Failed:', err);
      }
      void scheduleAutoBackup(error !== null);
      if (error !== null && !backupWarningShown) {
        backupWarningShown = true;
        await showMessage(backupFailedMessage(error instanceof Error ? error.message : String(error), await svc.settings.get('language')));
      }
    }, Math.min(Math.max(wait, 60_000), 2 ** 31 - 1)); // not while the app is starting, and no more than a timer can count
  }
  void scheduleAutoBackup();

  // ── Recurring expense timer ────────────────────────────────────────
  let recurringExpenseTimer: ReturnType<typeof setTimeout> | null = null;
  async function startRecurringExpenseTimer() {
    if (recurringExpenseTimer) { clearTimeout(recurringExpenseTimer); recurringExpenseTimer = null; }
    const mode = await svc.settings.get('recurring_generation_mode') ?? 'startup';
    if (mode !== 'scheduled') return;
    const hour = numberSetting('recurring_generation_hour', await svc.settings.get('recurring_generation_hour'));
    const now = new Date();
    const target = new Date(now);
    target.setHours(hour, 0, 0, 0);
    if (target <= now) target.setDate(target.getDate() + 1);
    recurringExpenseTimer = setTimeout(async () => {
      try {
        const count = await svc.recurringExpense.generateForMissedDays(1);
        if (count > 0 && mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('startup:recurringGenerated', { count });
        }
      } catch (err) { console.error('[RecurringExpenses] Timer failed:', err); }
      startRecurringExpenseTimer();
    }, target.getTime() - now.getTime());
    console.log(`[RecurringExpenses] Next generation at ${target.toLocaleString()}`);
  }
  startRecurringExpenseTimer();

  // Both follow their settings at once, also when a LAN client changes them.
  bus!.on('entity:mutated', ({ action, newValues }) => {
    if (action !== 'UPDATE_SETTING') return;
    if (newValues?.key === 'auto_backup_hours') void scheduleAutoBackup();
    if (String(newValues?.key).startsWith('recurring_generation_')) void startRecurringExpenseTimer();
  });
  svc.live.subscribe((topics) => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('live:changed', topics);
  });
  services = svc;
}

/** Serve the shop's other computers if this is the main device, and nobody otherwise. */
async function updateLanServer(): Promise<void> {
  lanError = null;
  if (deviceMode === 'client') copies.resume();
  else copies.pause();
  const local = isDev || process.argv.includes('--rest');
  const host = deviceMode === 'server' ? '0.0.0.0' : deviceMode === 'standalone' && local ? '127.0.0.1' : null;
  // A main computer that falls asleep stops every till of the shop.
  if (deviceMode === 'server') awake ??= powerSaveBlocker.start('prevent-app-suspension');
  else if (awake !== null) { powerSaveBlocker.stop(awake); awake = null; }
  if (!host) return lanServer.stop();
  try {
    await lanServer.start(services!, lanPort(), host);
  } catch (err) {
    if (deviceMode === 'server') lanError = err; // the user is told once the window is open
  }
}

function lanPort(): number {
  return Number(process.env.REST_PORT ?? deviceConfig.serverPort);
}

function openMainWindow(): void {
  createWindow();
  setTimeout(() => { void showStartupMessages(); }, 1500); // brief delay so the main window has time to render first
}

/** The app itself, once it is activated. */
async function startApp(): Promise<void> {
  if (deviceMode !== 'client') await startServices();
  lanStart = stepAside().then((isReplaced) => (isReplaced ? undefined : updateLanServer()));
  openMainWindow();
  setInterval(() => void stepAside(), LOOK_FOR_SUCCESSOR_MS).unref(); // the network may have been missing at first
}

/**
 * Another computer may have gone on from a copy of the data here. With two main
 * computers the shop would have two sets of books, so this one becomes a till.
 */
async function stepAside(): Promise<boolean> {
  if (deviceMode !== 'server' || !services?.copies.isKeptElsewhere) return false;
  const successor = await lanServer.findSuccessor();
  if (!successor || deviceMode !== 'server') return false;
  await lanServer.stop();
  console.log(`[Device] ${successor.name} has taken over`);
  if (await showMessage(replacedMessage(successor.name, await services.settings.get('language'))) === 0) await connectTo(successor);
  else { mayClose = true; app.quit(); }
  return true;
}

async function connectTo({ ip, port, id, turn }: ServerInfo): Promise<void> {
  await changeDevice(deviceConfigFrom({ mode: 'client', serverHost: ip, serverPort: port, serverId: id, serverTurn: turn }));
}

/** From now on this computer is something else. Its window opens anew, because it keeps the bridge it was opened with. */
async function changeDevice(next: DeviceConfig): Promise<void> {
  saveDeviceConfig(next);
  Object.assign(deviceConfig, next);
  deviceMode = next.mode;
  await updateLanServer();
  // Once the window has its answer
  setTimeout(() => {
    isReconfiguringWindow = true;
    mainWindow?.destroy();
    session.login = null;
    openMainWindow();
    isReconfiguringWindow = false;
  }, 100);
}

function restartApp(): void {
  // With better-sqlite3, all data is already on disk: no flush needed.
  try { baseRepo?.close(); } catch (err) { console.error('[Restart] Failed to close DB:', (err as Error).message); }
  // electron-builder portable sets PORTABLE_EXECUTABLE_FILE to the outer
  // wrapper exe. app.relaunch() only relaunches the inner electron.exe
  // which doesn't work for portable apps. Spawn the correct executable.
  const portableExe = process.env.PORTABLE_EXECUTABLE_FILE;
  if (portableExe) {
    require('child_process').spawn(portableExe, [], {
      detached: true,
      stdio: 'ignore',
    }).unref();
  } else {
    app.relaunch();
  }
  app.exit(0);
}

/** Without this the app would only disappear again. */
async function stopWithMessage(err: unknown): Promise<void> {
  console.error('[Startup] Fatal error:', err);
  await dialog.showMessageBox(startFailedMessage(err, app.getLocale().slice(0, 2)));
  app.exit(1);
}

/** Show a message box and wait until it is closed. Returns the button that was pressed. */
async function showMessage(message: Message): Promise<number> {
  if (!mainWindow || mainWindow.isDestroyed()) return 0;
  const { response } = await dialog.showMessageBox(mainWindow, { ...message, defaultId: 0, noLink: true });
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.focus();
    mainWindow.webContents.focus(); // native dialog can leave inputs unresponsive until refocus
  }
  return response;
}

async function askBeforeClosing(devices: { name: string; user: string }[]): Promise<void> {
  const language = await services!.settings.get('language').catch(() => null);
  if (await showMessage(closingMessage(devices, language)) !== 1) return;
  mayClose = true;
  mainWindow?.close();
}

/** What keeps the shop's computers from working together, and a way out of it. */
async function checkNetwork(language: string | null): Promise<void> {
  if (deviceMode !== 'server') return;
  if (!await lanServer.isReachable() && await showMessage(firewallMessage(language)) === 0
      && !await lanServer.makeReachable()) {
    await showMessage(firewallFailedMessage(language));
  }
  const other = await lanServer.findOther();
  if (other) await showMessage(secondServerMessage(other, language));
}

/** Tell the shop what happened to its data at startup: a recovery, the correction of past records. */
async function showStartupMessages(): Promise<void> {
  if (!services || !baseRepo) return;
  const language = await services.settings.get('language');
  await lanStart;
  if (tookOver) await showMessage(tookOverMessage(tookOver, language));
  tookOver = null;
  if (lanError) await showMessage(notConnectedMessage(lanError, lanPort(), language));
  else await checkNetwork(language);
  lanError = null;

  if (pendingRecovery) await showMessage(recoveryMessage(pendingRecovery, language));
  pendingRecovery = null;

  if (correctionError) await showMessage(correctionFailedMessage(correctionError, language));
  const correction = await unseenCorrection(baseRepo);
  if (!correction) return;
  const message = correctionMessage(correction, language);
  if (message && await showMessage(message) === 1 && correction.report) await shell.openPath(correction.report);
  await markCorrectionSeen(baseRepo, correction);
}

// ─── Application Lifecycle ────────────────────────────────────────────────────

app.setAppUserModelId('com.pharmasys.app');

// ── Single-instance lock ─────────────────────────────────────────────────────
// Without this, a second launch (desktop shortcut + start menu, or portable +
// installer) opens a SECOND process that loads the same SQLite file into its
// own memory. Both processes write back independently — last writer wins —
// silently destroying the other process's transactions, sales, and inventory
// changes. This is the most likely root cause of "everything gone by end of
// day" and "shift suddenly closed with all sales lost".
const gotInstanceLock = app.requestSingleInstanceLock();
if (!gotInstanceLock) {
  console.log('[Startup] Another PharmaSys instance is already running — exiting');
  app.exit(0);
}

app.on('second-instance', () => {
  // User clicked the icon while we're already running — focus the existing
  // window instead of letting Windows think nothing happened.
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  }
});

// Re-create a window when the app is activated with none open (macOS dock / taskbar).
// Registered once here — not per device-mode branch — so handlers can't accumulate.
app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});

// Whatever a page tries: no other page and no second window. It may reload
// itself, which is the way out of the error page.
app.on('web-contents-created', (_event, contents) => {
  contents.on('will-navigate', (event, url) => { if (url !== contents.getURL()) event.preventDefault(); });
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
});

process.on('unhandledRejection', (err) => console.error('[Unhandled]', err));

app.whenReady().then(async () => {
  try {
    if (!isDev) keepErrors(path.join(dataPath, 'errors.log'));
    console.log(`[Startup] Device mode: ${deviceMode}`);

    // Set license + machine ID paths before any license operations
    setLicensePath(dataPath);
    setMachineIdCachePath(dataPath);

    registerPdfSaving();
    registerReceiptPrinting(dataPath);
    registerWindowBar(isDev);
    // The program, or in the browser where it isn't installed
    ipcMain.handle('whatsapp:open', () => shell.openExternal(app.getApplicationNameForProtocol('whatsapp://') ? 'whatsapp://send' : 'https://web.whatsapp.com/'));
    ipcMain.handle('clock:open', () => shell.openExternal('ms-settings:dateandtime'));

    // ── IPC handler for device config (available in all modes) ───────────
    ipcMain.handle('device:getConfig', () => ({
      mode: deviceMode,
      chosen: fs.existsSync(configPath), // or this is the first start
      serverHost: deviceConfig.serverHost,
      serverPort: deviceConfig.serverPort,
      serverId: deviceConfig.serverId,
      lanIp: getLanIp(),
      allLanIps: getAllLanIps(),
    }));

    ipcMain.handle('device:saveConfig', async (_event, wanted: DeviceConfig) => {
      const next = { ...deviceConfigFrom(wanted), serverId: '', serverTurn: 0 }; // whichever answers there
      if (next.mode === 'client' && !next.serverHost) {
        return { success: false, error: 'Server IP address is required for client mode' };
      }
      if (next.mode !== 'client' && next.mode === deviceMode && next.serverPort === deviceConfig.serverPort) {
        return { success: true };
      }
      try {
        if (next.mode !== 'client') await startServices(); // first, because it can fail
        await changeDevice(next);
      } catch (err) {
        console.error('[Device] Could not change the device mode:', err);
        return { success: false, error: (err as Error).message };
      }
      return { success: true };
    });

    // ── The copy that this computer keeps of the data (on a client) ──────
    ipcMain.handle('copy:here', () => copies.here());
    ipcMain.handle('copy:prepare', () => copies.prepare());
    ipcMain.handle('copy:start', (_event, id: string) => copies.start(id));
    ipcMain.handle('copy:refresh', async () => { await copies.refresh(); return copies.here(); });
    ipcMain.handle('copy:stop', async () => { await copies.stop(); return copies.here(); });
    ipcMain.handle('copy:takeOver', async (_event, username: string, password: string) => {
      if (deviceMode !== 'client') return { success: false, error: 'This is the main computer: its data is here already.' };
      try {
        await copies.takeOver(String(username), String(password));
      } catch (err) {
        console.error('[Copy] Could not take over:', (err as Error).message);
        return { success: false, error: (err as Error).message };
      }
      saveDeviceConfig(deviceConfigFrom({ mode: 'server', serverPort: deviceConfig.serverPort }));
      setTimeout(restartApp, 500);
      return { success: true };
    });

    // ── Discovery + restart IPC (available in all modes, no auth) ─────────
    ipcMain.handle('discovery:scan', async () => {
      return discoverServers(3000);
    });

    ipcMain.handle('discovery:find', async (_event, id: string, turn: number) => {
      const isIt = (server: ServerInfo) => server.id === id && (server.turn ?? 0) >= turn;
      return (await discoverServers(3000, isIt)).find(isIt) ?? null;
    });

    // A client met its main device, for the first time or at a new address.
    ipcMain.handle('device:serverFound', (_event, found: { host: string; port: number; id: string; turn: number }) => {
      if (deviceMode !== 'client') return;
      const next = deviceConfigFrom({ mode: 'client', serverHost: found.host, serverPort: found.port, serverId: found.id, serverTurn: found.turn });
      if (!next.serverHost) return;
      Object.assign(deviceConfig, next);
      saveDeviceConfig(next);
      console.log(`[Device] Main device ${next.serverId} is at ${next.serverHost}:${next.serverPort}`);
    });

    ipcMain.handle('app:restart', restartApp);

    // ── License Gate ─────────────────────────────────────────────────────
    const skipLicense = isDev && process.argv.includes('--dev');
    const licenseCheck = skipLicense ? { valid: true } : checkLicense();

    if (licenseCheck.valid) {
      console.log(`[License] Valid${licenseCheck.daysRemaining === -1 ? ' (forever)' : ` (${licenseCheck.daysRemaining} days remaining)`}`);
      await startApp();
    } else {
      console.log(`[License] ${licenseCheck.reason}`);
      showActivationScreen(licenseCheck.reason);
    }
  } catch (err) {
    await stopWithMessage(err);
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin' && !isReconfiguringWindow) app.quit();
});

// Close the database connection cleanly before the process exits.
// With better-sqlite3, all committed data is already on disk (WAL mode).
// This just ensures the WAL is checkpointed and the connection is released.
app.on('will-quit', () => {
  if (baseRepo) {
    try { baseRepo.close(); } catch (err) {
      console.error('[Quit] DB close error:', (err as Error).message);
    }
  }
});

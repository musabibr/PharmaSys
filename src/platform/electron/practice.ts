/**
 * Practice mode: the same screens with an invented pharmacy, in a process, a
 * window and a folder of its own. It never opens a file of the shop, has no
 * network, no backups, no copies and no licence, and ends with the program
 * that started it.
 */
import { app, dialog, ipcMain, type BrowserWindow, type IpcMain } from 'electron';
import * as fs from 'fs';
import * as path from 'path';
import { todayLocalISO }   from '../../core/common/dates';
import { PRACTICE_USERS }  from '../../core/practice/practice-data';
import { isRefusedInPractice, practiceFiles, practiceStart, REFUSED_CHANNELS, type Made } from '../../core/practice/practice-files';
import { PracticeProgress } from '../../core/practice/practice-progress';
import { openPractice, type PracticeRoom } from '../../core/practice/practice-room';
import type { PracticeTaskId } from '../../core/practice/practice-tasks';
import { BusinessRuleError, SessionExpiredError } from '../../core/types/errors';
import type { UserRole }   from '../../core/types/models';
import { registerAllHandlers, type WindowSession } from '../../transport/ipc/register';
import { safeIpc, toIpcError } from '../../transport/middleware/error-handler';
import { keepPagesHere, newAppWindow } from './app-window';
import { keepErrors }      from './error-log';
import { registerPdfSaving } from './pdf-file';
import { registerPdfParser } from './pdf-parser';
import { registerReceiptPrinting } from './receipt-printer';
import { practiceFailedMessage } from './startup-messages';
import { registerWindowBar } from './window-bar';

const files = practiceFiles(app.getPath('userData'));
fs.mkdirSync(files.folder, { recursive: true });
// Before anything else asks for them: also what the window keeps, and the lock below, are in there.
app.setPath('userData', files.folder);
app.setPath('sessionData', files.folder);
app.setAppUserModelId('com.pharmasys.app.practice');
if (app.isPackaged) process.env.NODE_ENV = 'production';

const projectRoot = path.join(__dirname, '../../..');
const title = (language: string) => (language === 'ar' ? 'تدريب – PharmaSys' : 'PRACTICE – PharmaSys');

let start = practiceStart(process.argv);
let win: BrowserWindow | null = null;
let room: PracticeRoom | null = null;
let isBusy = false;
const session: WindowSession = { login: null };

const isRunning = (pid: number): boolean => {
  if (pid === 0) return false;
  try { process.kill(pid, 0); return true; } catch (err) { return (err as NodeJS.ErrnoException).code === 'EPERM'; }
};

if (!isRunning(start.parent) || !app.requestSingleInstanceLock()) app.exit(0);

app.on('second-instance', (_event, argv) => {
  start = { ...start, parent: practiceStart(argv).parent || start.parent };
  if (win?.isMinimized()) win.restore();
  win?.show();
  win?.focus();
});
// Also when the program was ended without a chance to say so.
setInterval(() => { if (!isRunning(start.parent)) app.quit(); }, 2000).unref();

keepPagesHere();
process.on('unhandledRejection', (err) => console.error('[Unhandled]', err));

/** Handlers that go away with the data they work on. What practice mode doesn't have says so. */
const channels = new Set<string>();
const refuse = () => toIpcError(new BusinessRuleError('This is not possible in practice. Nothing here is real.'));
const practiceIpc = {
  handle: (channel: string, listener: Parameters<IpcMain['handle']>[1]) => {
    channels.add(channel);
    ipcMain.handle(channel, isRefusedInPractice(channel) ? refuse : listener);
  },
} as IpcMain;

function closeRoom(): void {
  channels.forEach((channel) => ipcMain.removeHandler(channel));
  channels.clear();
  session.login = null;
  room?.repos.base.close();
  room = null;
}

function register({ services, bus }: PracticeRoom): void {
  registerAllHandlers(practiceIpc, services, session);
  const progress = new PracticeProgress(bus, services, files.done, (task) => win?.webContents.send('practice:done', task));
  const me = async () => {
    const user = session.login && await services.auth.whoIs(session.login);
    if (!user) throw new SessionExpiredError();
    return user;
  };
  practiceIpc.handle('practice:enter', (_event, role: UserRole) => safeIpc(async () => {
    const user = (await services.user.getAll()).find(({ username, is_active }) => username === PRACTICE_USERS[role] && is_active);
    if (!user) throw new BusinessRuleError('This person was changed or switched off while practising. Start again from the beginning.');
    session.login = await services.auth.loginOf(user.id);
    return { success: true, user };
  }));
  practiceIpc.handle('practice:getDone', () => safeIpc(async () => progress.of((await me()).id)));
  practiceIpc.handle('practice:tick', (_event, task: PracticeTaskId, isDone: boolean) => safeIpc(async () => {
    const { id } = await me();
    progress.tick(id, task, isDone === true);
    return progress.of(id);
  }));
  services.live.subscribe((topics) => win?.webContents.send('live:changed', topics));
}

/** While the pharmacy is being invented. */
function waitingPage(): string {
  const isArabic = start.language === 'ar';
  const text = isArabic ? 'لحظة من فضلك. نجهّز لك صيدلية وهمية للتدريب…' : 'One moment. A pharmacy to practise in is being made for you…';
  const [back, front] = start.theme === 'dark' ? ['#0a0f0d', '#e5e7eb'] : ['#ffffff', '#1f2937'];
  return `data:text/html;charset=utf-8,${encodeURIComponent(`<!DOCTYPE html><html dir="${isArabic ? 'rtl' : 'ltr'}"><title>${title(start.language)}</title>
    <body style="margin:0;height:100vh;display:flex;align-items:center;justify-content:center;border-top:44px solid #a21caf;box-sizing:border-box;background:${back};color:${front};font:600 20px 'Segoe UI',system-ui,sans-serif">${text}`)}`;
}

/** Opens the pharmacy and shows it. `anew`: whatever was done in it is forgotten. */
async function enter(anew: boolean): Promise<void> {
  if (isBusy || !win) return;
  isBusy = true;
  try {
    await win.loadURL(waitingPage());
    closeRoom();
    const now: Made = { day: todayLocalISO(), version: app.getVersion(), language: start.language };
    room = await openPractice(files, now, anew);
    if (room.isNew) await win.webContents.session.clearStorageData(); // carts and drafts of the one before
    await room.repos.settings.set('language', start.language);
    register(room);
    await win.loadFile(path.join(projectRoot, 'dist-renderer/index.html'));
  } finally {
    isBusy = false;
  }
}

async function stopWithMessage(err: unknown): Promise<void> {
  console.error('[Practice] Fatal error:', err);
  await dialog.showMessageBox(practiceFailedMessage(start.language));
  app.exit(1);
}

app.whenReady().then(async () => {
  keepErrors(path.join(files.folder, 'errors.log'));
  registerPdfSaving();
  registerPdfParser(files.folder);
  registerReceiptPrinting(files.folder);
  registerWindowBar(false);
  ipcMain.handle('device:getConfig', () => ({ mode: 'standalone', chosen: true, serverHost: '', serverPort: 3001, serverId: '', lanIp: '', allLanIps: [] }));
  REFUSED_CHANNELS.forEach((channel) => ipcMain.handle(channel, refuse));
  ipcMain.handle('practice:restart', () => { enter(true).catch(stopWithMessage); });
  ipcMain.handle('practice:close', () => app.quit());

  const opened = newAppWindow({
    title: title(start.language),
    preload: path.join(projectRoot, 'src/main/preload.js'),
    additionalArguments: ['--practice-room', `--practice-look=${start.language},${start.theme},${Date.now()}`],
  });
  win = opened;
  opened.on('page-title-updated', (event) => event.preventDefault());
  opened.on('closed', () => { win = null; });
  await enter(false);
}).catch(stopWithMessage);

app.on('window-all-closed', () => app.quit());
app.on('will-quit', closeRoom);

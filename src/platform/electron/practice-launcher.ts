/** Practice mode is this same program, started a second time with data of its own. */
import { ipcMain } from 'electron';
import { spawn, type ChildProcess } from 'child_process';
import { practiceArguments } from '../../core/practice/practice-files';

const running = new Set<ChildProcess>();
/** Where this one only runs with them, the second one needs them, too. */
const SAME_FOR_BOTH = ['--no-sandbox', '--disable-gpu'];

export function registerPracticeButton(): void {
  // While it is open already, the second start brings its window to the front and ends.
  ipcMain.handle('practice:start', async (_event, language: unknown, theme: unknown) => {
    const args = practiceArguments({ parent: process.pid, language: language === 'ar' ? 'ar' : 'en', theme: theme === 'dark' ? 'dark' : 'light' });
    const child = spawn(process.execPath, [...process.argv.filter((arg) => SAME_FOR_BOTH.includes(arg)), ...args], { stdio: 'ignore' });
    running.add(child);
    child.on('exit', () => running.delete(child));
    try {
      await new Promise((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject); });
      return { success: true };
    } catch (err) {
      running.delete(child);
      console.error('[Practice] Could not start:', err);
      return { failed: { message: 'Practice could not be started. Close the program, open it again, and try once more.', code: 'BUSINESS_RULE_ERROR', statusCode: 422 } };
    }
  });
}

/** It ends with the program it belongs to. */
export function stopPractice(): void {
  running.forEach((child) => child.kill());
  running.clear();
}

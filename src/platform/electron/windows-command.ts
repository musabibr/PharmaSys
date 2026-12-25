/** Commands of Windows, without a black window flashing up. */
import { execFile } from 'child_process';
import * as path from 'path';

export type Run = (program: string, args: string[], timeout: number, env?: NodeJS.ProcessEnv) => Promise<string>;

export const run: Run = (program, args, timeout, env) => new Promise((resolve, reject) => {
  execFile(program, args, { timeout, windowsHide: true, env: { ...process.env, ...env } }, (err, output) => (err ? reject(err) : resolve(output)));
});

export const POWERSHELL = path.win32.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');

/** The command itself is handed over, so it also runs where Windows allows no script files. */
export const powershellArgs = (command: string): string[] => ['-NoProfile', '-NonInteractive', '-Command', command];

/** Values belong into `env`, never into the command. */
export const powershell = (command: string, timeout: number, env?: NodeJS.ProcessEnv): Promise<string> =>
  run(POWERSHELL, powershellArgs(command), timeout, env);

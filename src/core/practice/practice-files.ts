/** Where practice mode keeps its files, and how it is started. Nothing here touches a file. */
import assert from 'assert';
import * as path from 'path';
import type { PracticeLanguage } from './practice-data';

/** Starts the program with invented data, beside the one that is running. */
export const PRACTICE_FLAG = '--practice';

export const isPractice = (argv: readonly string[]): boolean => argv.includes(PRACTICE_FLAG);

export interface PracticeStart {
  /** The process of the program it belongs to. It never runs without it. */
  parent: number;
  language: PracticeLanguage;
  theme: 'light' | 'dark';
}

export function practiceArguments({ parent, language, theme }: PracticeStart): string[] {
  return [PRACTICE_FLAG, `--practice-of=${parent}`, `--practice-language=${language}`, `--practice-theme=${theme}`];
}

export function practiceStart(argv: readonly string[]): PracticeStart {
  const value = (name: string) => argv.find((arg) => arg.startsWith(`--practice-${name}=`))?.split('=')[1] ?? '';
  const parent = Number(value('of'));
  return {
    parent: Number.isInteger(parent) && parent > 0 ? parent : 0,
    language: value('language') === 'ar' ? 'ar' : 'en',
    theme: value('theme') === 'dark' ? 'dark' : 'light',
  };
}

export interface PracticeFiles {
  /** Instead of the folder of the program: also the kept carts, drafts and settings of the window are in there. */
  folder: string;
  data: string;
  database: string;
  /** Written last. Without it, the data was never finished. */
  made: string;
  /** The tasks that were done. */
  done: string;
}

/** `programFolder`: where the program of the shop keeps everything, with its own data in `data`. */
export function practiceFiles(programFolder: string): PracticeFiles {
  const folder = path.join(programFolder, 'practice');
  const data = path.join(folder, 'data');
  return { folder, data, database: path.join(data, 'practice.db'), made: path.join(data, 'made.json'), done: path.join(data, 'done.json') };
}

/** What may be emptied: the data of practice mode, and never another folder. */
export function assertPracticeData(folder: string): void {
  const [data, practice] = path.resolve(folder).split(path.sep).reverse();
  assert(data === 'data' && practice === 'practice', `Not the data of practice mode: ${folder}`);
}

export interface Made { day: string; version: string; language: PracticeLanguage }

/** Its dates are counted from the day it was made, so it is made anew every day, and by every version. */
export function isStillGood(made: unknown, now: Made): boolean {
  const { day, version, language } = (made ?? {}) as Partial<Made>;
  return day === now.day && version === now.version && language === now.language;
}

/**
 * What a shop has and practice mode doesn't: copies of the data, other
 * computers, and a way to send something to somebody.
 */
const NOT_IN_PRACTICE = /^(backup|copies|copy|discovery|device|whatsapp|app:restart|clock:open|practice:start)(:|$)/;

export const isRefusedInPractice = (channel: string): boolean => channel !== 'device:getConfig' && NOT_IN_PRACTICE.test(channel);

/** Those that only main.ts answers, for the shop. */
export const REFUSED_CHANNELS = [
  'app:restart', 'backup:restoreFromFile', 'backup:saveAs', 'clock:open', 'copies:saveOutside', 'copy:here', 'copy:prepare', 'copy:refresh', 'copy:start', 'copy:stop', 'copy:takeOver',
  'device:getMainStatus', 'device:makeReachable', 'device:saveConfig', 'device:serverFound', 'device:setAutostart', 'discovery:find', 'discovery:scan', 'practice:start', 'whatsapp:open',
];

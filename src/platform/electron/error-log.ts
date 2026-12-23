import * as fs from 'fs';
import { format } from 'util';

const LIMIT = 1_000_000; // bytes; one older file is kept

/**
 * An installed app has no console. Keep what would have been printed there as
 * an error, so that a problem in the shop can be looked into later.
 */
export function keepErrors(file: string): void {
  const print = console.error;
  console.error = (...args: unknown[]) => {
    print(...args);
    try {
      if ((fs.statSync(file, { throwIfNoEntry: false })?.size ?? 0) > LIMIT) fs.renameSync(file, `${file}.old`);
      fs.appendFileSync(file, `${new Date().toISOString()} ${format(...args)}\n`);
    } catch { /* the disk may be the problem */ }
  };
}

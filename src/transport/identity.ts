/** What a computer is on the shop's network, whatever address it has today. */
import { randomUUID } from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

/**
 * Raised when the devices of a shop no longer work with those of the version
 * before. preload-rest.js has the same number.
 */
export const PROTOCOL = 3;

export interface Identity {
  id: string;
  name: string;
}

/** Kept in a file next to the database, not in it: a backup may be restored on another computer. */
export function identityOf(dataPath: string): Identity {
  const file = path.join(dataPath, 'device-id');
  let id = '';
  try { id = fs.readFileSync(file, 'utf8').trim(); } catch { /* the first start */ }
  if (!/^[\w-]{20,64}$/.test(id)) {
    id = randomUUID();
    fs.mkdirSync(dataPath, { recursive: true });
    fs.writeFileSync(file, id);
  }
  return { id, name: os.hostname() };
}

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
  /** How often another computer has gone on with the data of a broken one. Of two with the same ID, the higher one counts. */
  turn: number;
}

const files = (dataPath: string) => ({ id: path.join(dataPath, 'device-id'), turn: path.join(dataPath, 'device-turn') });

const read = (file: string): string => {
  try { return fs.readFileSync(file, 'utf8').trim(); } catch { return ''; } // the first start
};

/** Kept in a file next to the database, not in it: a backup may be restored on another computer. */
export function identityOf(dataPath: string): Identity {
  const file = files(dataPath);
  let id = read(file.id);
  if (!/^[\w-]{20,64}$/.test(id)) {
    id = randomUUID();
    fs.mkdirSync(dataPath, { recursive: true });
    fs.writeFileSync(file.id, id);
  }
  return { id, name: os.hostname(), turn: Number(read(file.turn)) || 0 };
}

/** This computer goes on in the place of the one that broke. */
export function becomeIdentity(dataPath: string, { id, turn }: Identity): void {
  fs.writeFileSync(files(dataPath).id, id);
  fs.writeFileSync(files(dataPath).turn, String(turn + 1));
}

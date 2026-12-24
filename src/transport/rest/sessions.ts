import { createHash, randomBytes } from 'crypto';
import * as fs from 'fs';
import type { AuthService, Login } from '../../core/services/auth.service';
import type { UserPublic } from '../../core/types/models';

/** A till nobody uses any more logs itself out after a full shift. */
const MAX_IDLE_MS = 8 * 60 * 60 * 1000;
/** How exactly the file knows when a till was last used. */
const SAVE_EVERY_MS = 60_000;

interface Session {
  login: Login;
  lastUsed: number;
}

/**
 * Who is logged in on the devices of the network, each known by a token. With
 * a file they stay logged in when the main device restarts. It holds only what
 * tokens can be recognised by, not the tokens. It isn't in the database,
 * because a restored backup replaces that.
 */
export class Sessions {
  private readonly open: Map<string, Session>;
  private saved = 0;

  constructor(private readonly auth: AuthService, private readonly file?: string) {
    this.open = new Map(this.read().filter(([, session]) => !isIdle(session)));
  }

  /** Returns the token that stands for this login from now on. */
  start(login: Login): string {
    for (const [key, session] of this.open) if (isIdle(session)) this.open.delete(key);
    const token = randomBytes(32).toString('hex');
    this.open.set(keyOf(token), { login, lastUsed: Date.now() });
    this.save();
    return token;
  }

  /** The user behind a token, or undefined if it doesn't count, or no longer. */
  async user(token: string): Promise<UserPublic | undefined> {
    const key = keyOf(token);
    const session = this.open.get(key);
    if (!session) return undefined;
    const user = isIdle(session) ? undefined : await this.auth.whoIs(session.login);
    if (user) {
      session.lastUsed = Date.now();
      if (session.lastUsed - this.saved > SAVE_EVERY_MS) this.save();
    } else {
      this.end(token);
    }
    return user;
  }

  /** The user changed their own password on this device, so it stays logged in. */
  async renew(token: string, userId: number): Promise<void> {
    this.open.set(keyOf(token), { login: await this.auth.loginOf(userId), lastUsed: Date.now() });
    this.save();
  }

  end(token: string): void {
    if (this.open.delete(keyOf(token))) this.save();
  }

  private read(): Array<[string, Session]> {
    if (!this.file) return [];
    try {
      const entries = JSON.parse(fs.readFileSync(this.file, 'utf8')) as Array<[string, Session]>;
      return entries.filter(([key, session]) => typeof key === 'string' && typeof session?.login?.userId === 'number');
    } catch {
      return []; // the first start, or unreadable: everybody logs in again
    }
  }

  private save(): void {
    this.saved = Date.now();
    if (!this.file) return;
    try {
      fs.writeFileSync(`${this.file}.tmp`, JSON.stringify([...this.open]), { mode: 0o600 });
      fs.renameSync(`${this.file}.tmp`, this.file);
    } catch (err) {
      console.warn('[REST] Could not save who is logged in:', (err as Error).message);
    }
  }
}

function keyOf(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function isIdle(session: Session): boolean {
  return !(Date.now() - session.lastUsed <= MAX_IDLE_MS);
}

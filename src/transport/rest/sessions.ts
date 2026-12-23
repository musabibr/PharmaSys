import { randomBytes } from 'crypto';
import type { AuthService, Login } from '../../core/services/auth.service';
import type { UserPublic } from '../../core/types/models';

/** A till nobody uses any more logs itself out after a full shift. */
const MAX_IDLE_MS = 8 * 60 * 60 * 1000;

/** Who is logged in on the devices of the network, each known by a token. */
export class Sessions {
  private readonly open = new Map<string, { login: Login; lastUsed: number }>();

  constructor(private readonly auth: AuthService) {}

  /** Returns the token that stands for this login from now on. */
  start(login: Login): string {
    for (const [token, session] of this.open) if (isIdle(session)) this.open.delete(token);
    const token = randomBytes(32).toString('hex');
    this.open.set(token, { login, lastUsed: Date.now() });
    return token;
  }

  /** The user behind a token, or undefined if it doesn't count, or no longer. */
  async user(token: string): Promise<UserPublic | undefined> {
    const session = this.open.get(token);
    if (!session) return undefined;
    const user = isIdle(session) ? undefined : await this.auth.whoIs(session.login);
    if (user) session.lastUsed = Date.now();
    else this.open.delete(token);
    return user;
  }

  /** The user changed their own password on this device, so it stays logged in. */
  async renew(token: string, userId: number): Promise<void> {
    this.open.set(token, { login: await this.auth.loginOf(userId), lastUsed: Date.now() });
  }

  end(token: string): void {
    this.open.delete(token);
  }
}

function isIdle(session: { lastUsed: number }): boolean {
  return Date.now() - session.lastUsed > MAX_IDLE_MS;
}

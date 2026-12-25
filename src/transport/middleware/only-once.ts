import type { RequestHandler } from 'express';
import type { ServiceContainer } from '../../core/services/index';
import type { Answer } from '../../core/services/saved-request.service';

declare global {
  namespace Express {
    interface Request {
      /** Set for a change with a number: carries it out, or gives the answer from the first time. */
      carryOut?: (work: () => Promise<Answer>) => Promise<Answer>;
    }
  }
}

/** Logins live outside the database, and a restored backup replaces it. */
const NOT_IN_THE_DATABASE = /^\/(auth|backups|copies)(\/|$)/;

/** Makes sure that a change a device sends again, because no answer arrived, is saved once. See handle(). */
export function onlyOnce(services: ServiceContainer): RequestHandler {
  return (req, _res, next) => {
    const number = req.get('idempotency-key');
    const user = req.user;
    if (number && user && req.method !== 'GET' && !NOT_IN_THE_DATABASE.test(req.path)) {
      req.carryOut = (work) => services.savedRequest.once(number, user.id, work);
    }
    next();
  };
}

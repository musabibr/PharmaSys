/**
 * Route helpers — eliminates repetitive try/catch boilerplate in REST routes.
 */

import type { Request, Response, NextFunction } from 'express';

type RouteHandler = (req: Request, res: Response) => void | Promise<void>;

/**
 * Wraps an async route handler to forward any thrown error to the Express error handler.
 * Replaces the manual `try { ... } catch (e) { next(e); }` pattern. A change with a
 * number is carried out once, however often it arrives.
 */
export function handle(fn: RouteHandler) {
  return (req: Request, res: Response, next: NextFunction): void => {
    (req.carryOut ? answerOnce(fn, req, res) : answer(fn, req, res)).catch(next);
  };
}

async function answer(fn: RouteHandler, req: Request, res: Response): Promise<void> {
  await fn(req, res);
}

/** Nothing leaves before it is saved: the answer is held back until the transaction is over. */
async function answerOnce(fn: RouteHandler, req: Request, res: Response): Promise<void> {
  const send = res.json;
  try {
    const { status, body } = await req.carryOut!(async () => {
      let held: unknown;
      res.json = (json) => { held = json; return res; };
      await fn(req, res);
      return { status: res.statusCode, body: held };
    });
    res.status(status);
    send.call(res, body);
  } finally {
    res.json = send;
  }
}

/** What someone typed: "0912" and "true" in here are neither a number nor a switch. */
const FREE_TEXT = new Set(['q', 'search', 'bank_name', 'customer_name']);

/**
 * The filters a LAN client sent as a query string, as the desktop app would
 * pass them. In a URL everything is text, and the text "false" counts as true.
 */
export function filtersFrom<T extends object>(req: Request): T {
  const filters: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(req.query)) {
    if (typeof value !== 'string' || value.trim() === '') continue;
    if (FREE_TEXT.has(name)) filters[name] = value;
    else if (name.endsWith('_ids')) filters[name] = value.split(',').map(Number).filter(Boolean);
    else if (value === 'true' || value === 'false') filters[name] = value === 'true';
    else filters[name] = Number.isNaN(Number(value)) ? value : Number(value);
  }
  return filters as T;
}

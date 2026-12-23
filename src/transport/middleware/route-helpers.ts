/**
 * Route helpers — eliminates repetitive try/catch boilerplate in REST routes.
 */

import type { Request, Response, NextFunction } from 'express';

type RouteHandler = (req: Request, res: Response) => void | Promise<void>;

/**
 * Wraps an async route handler to forward any thrown error to the Express error handler.
 * Replaces the manual `try { ... } catch (e) { next(e); }` pattern.
 */
export function handle(fn: RouteHandler) {
  return (req: Request, res: Response, next: NextFunction): void => {
    try {
      const result = fn(req, res);
      if (result && typeof result === 'object' && 'catch' in result) {
        (result as Promise<void>).catch(next);
      }
    } catch (e) {
      next(e);
    }
  };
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

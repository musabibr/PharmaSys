/**
 * Express application setup.
 * Mounts all route groups under /api/v1 and wires shared middleware.
 */

import * as path                     from 'path';
import express, { type Application, type RequestHandler } from 'express';
import cors                          from 'cors';
import { rateLimit }                 from 'express-rate-limit';
import type { ServiceContainer }     from '../../core/services/index';
import { expressErrorHandler }       from '../middleware/error-handler';
import { identify }                  from '../middleware/auth.middleware';
import { onlyOnce }                  from '../middleware/only-once';
import { PROTOCOL, identityOf }      from '../identity';
import { MAX_REQUEST_BYTES }         from '../limits';
import { Sessions }                  from './sessions';

import { authRoutes }                from './routes/auth.routes';
import { userRoutes }                from './routes/user.routes';
import { productRoutes }             from './routes/product.routes';
import { batchRoutes }               from './routes/batch.routes';
import { transactionRoutes }         from './routes/transaction.routes';
import { shiftRoutes }               from './routes/shift.routes';
import { expenseRoutes }             from './routes/expense.routes';
import { cashExchangeRoutes }        from './routes/cash-exchange.routes';
import { reportRoutes }              from './routes/report.routes';
import {
  categoryRoutes, heldSaleRoutes,
  auditRoutes, settingsRoutes, backupRoutes, copyRoutes, appInfoRoutes, savedRequestRoutes,
} from './routes/misc.routes';
import { purchaseRoutes }           from './routes/purchase.routes';
import { recurringExpenseRoutes }  from './routes/recurring-expense.routes';
import { createCycleCountRoutes }   from './routes/cycle-count.routes';
import { createCountRoundRoutes }   from './routes/count-round.routes';
import { liveRoutes }               from './routes/live.routes';
import { purchaseOrderRoutes }      from './routes/purchase-order.routes';
import { orderListRoutes }          from './routes/order-list.routes';

/** `dataPath`: where the computer keeps who it is and who is logged in. Without it, both last until it stops. */
export function createApp(services: ServiceContainer, dataPath?: string): Application {
  const app = express();
  const sessions = new Sessions(services.auth, dataPath && path.join(dataPath, 'sessions.json'));
  const identity = dataPath ? identityOf(dataPath) : {};
  const { version } = require('../../../package.json') as { version: string };

  // ─── Global Middleware ───────────────────────────────────────────────────────

  // CORS: restrict to LAN IPs + localhost unless CORS_ORIGIN is explicitly set
  const corsOrigin = process.env.CORS_ORIGIN;
  app.use(cors({
    origin: corsOrigin
      ? corsOrigin
      : (origin, cb) => {
          // Allow requests with no origin (same-origin, curl, Electron)
          // Allow no-origin (same-origin, curl) and 'null' origin (file:// in Electron client)
          if (!origin || origin === 'null') return cb(null, true);
          // Allow localhost and private network IPs
          const allowed = /^https?:\/\/(localhost|127\.0\.0\.1|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})(:\d+)?$/;
          cb(null, allowed.test(origin));
        },
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH'],
    allowedHeaders: ['Content-Type', 'Authorization', 'x-session-token', 'Idempotency-Key'],
    maxAge: 2 * 60 * 60, // or else a browser asks for permission before nearly every request
  }));

  // Security headers
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('X-XSS-Protection', '1; mode=block');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  // Only for strangers: one scanned item takes several requests, and a busy
  // till would run into any limit that protects.
  const strangerLimiter = rateLimit({
    windowMs: 60 * 1000, max: 100, skip: (req) => req.user !== undefined,
    standardHeaders: true, legacyHeaders: false,
    message: { error: 'Too many requests. Please try again in a minute.', code: 'RATE_LIMIT_EXCEEDED' },
  });
  // Wrong passwords and security answers from one device. Right ones don't count.
  // Several people share a till, and an account is locked long before this.
  const guessLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, max: 30, skipSuccessfulRequests: true,
    standardHeaders: true, legacyHeaders: false,
    message: { error: 'Too many attempts. Please try again in 15 minutes.', code: 'RATE_LIMIT_EXCEEDED' },
  });

  // ─── Health Check ────────────────────────────────────────────────────────────
  app.get('/health', (_req, res) => {
    res.json({ status: 'ok', ts: new Date().toISOString(), now: Date.now(), protocol: PROTOCOL, version, ...identity });
  });

  // ─── API Routes ──────────────────────────────────────────────────────────────
  const api = express.Router();

  api.use(['/auth/login', '/auth/reset-password', '/auth/security-question'], guessLimiter);
  api.use('/auth',         authRoutes(services, sessions));
  api.use('/users',        userRoutes(services, sessions));
  api.use('/categories',   categoryRoutes(services));
  api.use('/products',     productRoutes(services));
  api.use('/batches',      batchRoutes(services));
  api.use('/transactions', transactionRoutes(services));
  api.use('/shifts',       shiftRoutes(services));
  api.use('/expenses',     expenseRoutes(services));
  api.use('/cash-exchanges', cashExchangeRoutes(services));
  api.use('/held-sales',   heldSaleRoutes(services));
  api.use('/reports',      reportRoutes(services));
  api.use('/audit',        auditRoutes(services));
  api.use('/settings',     settingsRoutes(services));
  api.use('/backups',      backupRoutes(services));
  api.use('/copies',       copyRoutes(services));
  api.use('/purchases',             purchaseRoutes(services));
  api.use('/recurring-expenses',   recurringExpenseRoutes(services));
  api.use('/cycle-counts',         createCycleCountRoutes(services));
  api.use('/count-rounds',         createCountRoundRoutes(services));
  api.use('/purchase-orders',      purchaseOrderRoutes(services));
  api.use('/order-list',           orderListRoutes(services));
  api.use('/app',          appInfoRoutes(services));
  api.use('/requests',     savedRequestRoutes(services));
  api.use('/live',         liveRoutes(services));

  // An import of a few thousand products is a large request; strangers have no reason to send one.
  const small = express.json({ limit: '1mb' });
  const large = express.json({ limit: MAX_REQUEST_BYTES });
  const readBody: RequestHandler = (req, res, next) => (req.user ? large : small)(req, res, next);

  app.use('/api/v1', identify(sessions), strangerLimiter, readBody, onlyOnce(services), api);

  // 404 handler
  app.use((_req, res) => {
    res.status(404).json({ error: 'Route not found', code: 'NOT_FOUND' });
  });

  // Global error handler — must be last
  app.use(expressErrorHandler);

  return app;
}

import { Router } from 'express';
import type { ServiceContainer } from '../../../core/services/index';
import { requireAdmin, requireAuth } from '../../middleware/auth.middleware';
import { handle } from '../../middleware/route-helpers';

/** A line now and then, so that nothing between the computers takes the connection for dead. */
const HEARTBEAT_MS = 20_000;

/** An answer that never ends: a line for each time something was changed. Only what, not the data. */
export function liveRoutes(services: ServiceContainer): Router {
  const router = Router();

  router.get('/', requireAuth, (req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
    res.write(':\n\n');
    const stop = services.live.subscribe((topics) => { res.write(`data: ${JSON.stringify(topics)}\n\n`); }, {
      name: String(req.query.device ?? '').slice(0, 64),
      address: (req.socket.remoteAddress ?? '').replace(/^::ffff:/, ''),
      user: req.user!.full_name || req.user!.username,
      since: new Date().toISOString(),
    });
    const heartbeat = setInterval(() => res.write(':\n\n'), HEARTBEAT_MS);
    heartbeat.unref();
    res.on('close', () => { clearInterval(heartbeat); stop(); });
  });

  router.get('/devices', requireAdmin, handle(async (_req, res) => {
    res.json({ data: services.live.devices });
  }));

  router.get('/clock', requireAuth, handle(async (_req, res) => {
    res.json({ data: await services.clock.getDoubt() });
  }));

  router.post('/clock/confirm', requireAdmin, handle(async (req, res) => {
    await services.clock.confirm(req.user!.id);
    res.json({ data: await services.clock.getDoubt() });
  }));

  return router;
}

/**
 * A LAN client runs the same screens as the server's own window, over HTTP.
 * Nothing else ties the two bridges and the routes together, so a renamed route
 * or a method in only one of them breaks LAN clients without anyone noticing.
 */
import { createTestContext } from '../helpers/test-db';
import { createApp } from '@transport/rest/server';
import { openDesktop, openLanClient, OUTSIDE } from './helpers/bridges';
import { differences, spendWorkday } from './helpers/workday';

// The same day's work on two copies of the same database.
it('gives a LAN client the same answers as the server\'s own window', async () => {
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
  const desktop = await spendWorkday(openDesktop);
  const lan = await spendWorkday(openLanClient);

  expect(lan.offered.sort()).toEqual(desktop.offered.sort());
  // Nothing was left out.
  const asked = new Set(desktop.log.map((a) => a.method));
  expect(desktop.offered.filter((m) => !asked.has(m)).sort()).toEqual(OUTSIDE);

  expect(differences(desktop.log, lan.log)).toEqual([]);
}, 60_000);

// Express runs the first route that fits: "/by-product" after "/:id" is never reached.
it('has no route hidden behind an earlier one', async () => {
  interface Layer { match(url: string): boolean; route?: { path: string; methods: Record<string, boolean> }; handle?: { stack?: Layer[] } }
  const hidden: string[] = [];
  const check = (stack: Layer[]) => stack.forEach((layer, i) => {
    if (layer.handle?.stack) check(layer.handle.stack);
    if (!layer.route) return;
    const { path: route, methods } = layer.route;
    const url = route.replace(/:\w+/g, '7');
    const earlier = stack.slice(0, i).find((l) => l.route && Object.keys(methods).some((m) => l.route!.methods[m]) && l.match(url));
    if (earlier) hidden.push(`${Object.keys(methods)} ${route} is behind ${earlier.route!.path}`);
  });
  const ctx = await createTestContext();
  check((createApp(ctx.services) as unknown as { router: { stack: Layer[] } }).router.stack);
  ctx.destroy();
  expect(hidden).toEqual([]);
});

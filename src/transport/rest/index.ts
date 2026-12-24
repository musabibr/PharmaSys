/** Starts the REST server, for the Electron app and for platform/server. */

import { createServer, type Server } from 'http';
import * as os from 'os';
import { createApp } from './server';
import type { ServiceContainer } from '../../core/services/index';

/** Returns all non-internal IPv4 addresses with adapter names. */
export function getAllLanIps(): Array<{ name: string; address: string }> {
  const results: Array<{ name: string; address: string }> = [];
  const ifaces = os.networkInterfaces();
  for (const [name, addrs] of Object.entries(ifaces)) {
    for (const iface of addrs ?? []) {
      if (iface.family === 'IPv4' && !iface.internal) {
        results.push({ name, address: iface.address });
      }
    }
  }
  return results;
}

/** Returns the most likely LAN IP (prefers Wi-Fi, then 192.168.x.x, then 10.x.x.x). */
export function getLanIp(): string {
  const ips = getAllLanIps();
  if (ips.length === 0) return '127.0.0.1';
  // Prefer Wi-Fi adapter by name
  const wifi = ips.find(i => /wi-fi|wifi|wlan/i.test(i.name));
  if (wifi) return wifi.address;
  // Then 192.168.x.x (common router range)
  const lan192 = ips.find(i => i.address.startsWith('192.168.'));
  if (lan192) return lan192.address;
  // Then 10.x.x.x
  const lan10 = ips.find(i => i.address.startsWith('10.'));
  if (lan10) return lan10.address;
  return ips[0].address;
}

/** Rejects if the server can't listen, for example because another program has the port. */
export function startRestServer(
  services: ServiceContainer,
  port: number = 3001,
  host: string = '127.0.0.1',
  dataPath?: string,
): Promise<Server> {
  return new Promise((resolve, reject) => {
    // Not app.listen(): Express calls its callback on errors too.
    const server = createServer(createApp(services, dataPath));
    server.on('error', (err) => {
      reject(err);
      console.error('[REST] Server error:', err.message);
    });
    server.listen(port, host, () => {
      console.log(`[REST] PharmaSys API running on http://${host}:${port}/api/v1`);
      resolve(server);
    });
  });
}

/** The server that the shop's other computers connect to, while this one is the main device. */
import { execFile } from 'child_process';
import type { Socket } from 'dgram';
import type { Server } from 'http';
import type { ServiceContainer } from '../../core/services/index';
import { DISCOVERY_PORT, startDiscoveryResponder } from '../../transport/discovery';
import { identityOf } from '../../transport/identity';
import { getLanIp, startRestServer } from '../../transport/rest/index';

export class LanServer {
  private running: { port: number; host: string; server: Server; discovery: Socket | null } | null = null;

  constructor(private readonly dataPath: string) {}

  /** Rejects if the port can't be used. With 127.0.0.1 only this computer can connect. */
  async start(services: ServiceContainer, port: number, host = '0.0.0.0'): Promise<void> {
    if (this.running?.port === port && this.running.host === host) return;
    await this.stop();
    const forOthers = host !== '127.0.0.1';
    if (forOthers) {
      openFirewall('PharmaSys Server', 'TCP', port);
      openFirewall('PharmaSys Discovery', 'UDP', DISCOVERY_PORT);
    }
    const server = await startRestServer(services, port, host, this.dataPath);
    this.running = { port, host, server, discovery: forOthers ? startDiscoveryResponder(port, identityOf(this.dataPath)) : null };
    if (forOthers) console.log(`[LAN] Other devices can connect to ${getLanIp()}:${port}`);
  }

  async stop(): Promise<void> {
    if (!this.running) return;
    const { server, discovery } = this.running;
    this.running = null;
    discovery?.close();
    const closed = new Promise((done) => server.close(done));
    server.closeAllConnections(); // a till keeps its connection open between requests
    await closed;
  }
}

/** Let other computers through the Windows firewall. The first time needs administrator rights. */
function openFirewall(name: string, protocol: 'TCP' | 'UDP', port: number): void {
  if (process.platform !== 'win32') return;
  const rule = (args: string[], done: (err: Error | null, output: string) => void) =>
    execFile('netsh', ['advfirewall', 'firewall', ...args], { timeout: 5000 }, done);

  rule(['show', 'rule', `name=${name}`], (missing, output) => {
    if (!missing && output.includes(String(port))) return;
    rule(['add', 'rule', `name=${name}`, 'dir=in', 'action=allow', `protocol=${protocol}`, `localport=${port}`], (err) => {
      if (err) console.warn(`[Firewall] Could not open ${protocol} ${port} (may need administrator rights):`, err.message);
    });
  });
}

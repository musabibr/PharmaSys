/** The server that the shop's other computers connect to, while this one is the main device. */
import type { Socket } from 'dgram';
import type { Server } from 'http';
import type { ServiceContainer } from '../../core/services/index';
import { DISCOVERY_PORT, discoverServers, startDiscoveryResponder, type ServerInfo } from '../../transport/discovery';
import { identityOf } from '../../transport/identity';
import { getAllLanIps, getLanIp, startRestServer } from '../../transport/rest/index';
import { Firewall, type OpenPort } from './firewall';

export class LanServer {
  private running: { port: number; host: string; server: Server; discovery: Socket | null } | null = null;

  private readonly firewall = new Firewall();

  constructor(private readonly dataPath: string) {}

  private get ports(): OpenPort[] {
    if (!this.running?.discovery) return [];
    return [
      { name: 'PharmaSys Server', protocol: 'TCP', port: this.running.port },
      { name: 'PharmaSys Discovery', protocol: 'UDP', port: DISCOVERY_PORT },
    ];
  }

  /** Rejects if the port can't be used. With 127.0.0.1 only this computer can connect. */
  async start(services: ServiceContainer, port: number, host = '0.0.0.0'): Promise<void> {
    if (this.running?.port === port && this.running.host === host) return;
    await this.stop();
    const forOthers = host !== '127.0.0.1';
    const server = await startRestServer(services, port, host, this.dataPath);
    this.running = { port, host, server, discovery: forOthers ? startDiscoveryResponder(port, identityOf(this.dataPath)) : null };
    if (forOthers) console.log(`[LAN] Other devices can connect to ${getLanIp()}:${port}`);
  }

  /** Whether the firewall lets the others in. It opens it if that needs no question. */
  async isReachable(): Promise<boolean> {
    return this.firewall.open(this.ports);
  }

  /** Windows asks for permission. */
  async makeReachable(): Promise<boolean> {
    return this.firewall.openAsAdministrator(this.ports);
  }

  /** Another main computer in the same network: the shop would have two sets of books. */
  async findOther(): Promise<ServerInfo | undefined> {
    if (!this.running?.discovery) return undefined;
    const { id } = identityOf(this.dataPath);
    const own = new Set(getAllLanIps().map(({ address }) => address));
    return (await discoverServers(3000)).find((server) => server.id !== id && !own.has(server.ip));
  }

  /** The computer that has gone on from a copy of the data here, while this one was away. */
  async findSuccessor(): Promise<ServerInfo | undefined> {
    const { id, turn } = identityOf(this.dataPath);
    const isLater = (server: ServerInfo) => server.id === id && (server.turn ?? 0) > turn;
    return (await discoverServers(3000, isLater)).find(isLater);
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

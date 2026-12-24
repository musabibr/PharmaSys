/** The Windows firewall, which keeps other computers out until it has a rule for each port. */
import { execFile } from 'child_process';

export interface OpenPort {
  name: string;
  protocol: 'TCP' | 'UDP';
  port: number;
}

type Run = (program: string, args: string[], timeout: number) => Promise<string>;

const run: Run = (program, args, timeout) => new Promise((resolve, reject) => {
  execFile(program, args, { timeout, windowsHide: true }, (err, output) => (err ? reject(err) : resolve(output)));
});

const addRule = ({ name, protocol, port }: OpenPort, quote = '') =>
  ['advfirewall', 'firewall', 'add', 'rule', `name=${quote}${name}${quote}`, 'dir=in', 'action=allow', `protocol=${protocol}`, `localport=${port}`];

export class Firewall {
  constructor(private readonly runs: Run = run, private readonly windows = process.platform === 'win32') {}

  /** Whether other computers get through. The words in the answer depend on the language of Windows, the number doesn't. */
  async isOpen(ports: OpenPort[]): Promise<boolean> {
    if (!this.windows) return true;
    const open = await Promise.all(ports.map(({ name, port }) =>
      this.runs('netsh', ['advfirewall', 'firewall', 'show', 'rule', `name=${name}`], 5000)
        .then((rules) => new RegExp(`:\\s*${port}\\s*$`, 'm').test(rules), () => false))); // it fails when there is no such rule
    return open.every(Boolean);
  }

  /** Works without a question only if the app runs with administrator rights. */
  async open(ports: OpenPort[]): Promise<boolean> {
    if (await this.isOpen(ports)) return true;
    for (const port of ports) await this.runs('netsh', addRule(port), 5000).catch(() => {});
    return this.isOpen(ports);
  }

  /** Windows asks the user for permission, and perhaps for the password of an administrator. */
  async openAsAdministrator(ports: OpenPort[]): Promise<boolean> {
    if (!this.windows) return true;
    const commands = ports.map((port) => `netsh ${addRule(port, '"').join(' ')}`).join(' & ');
    await this.runs('powershell', ['-NoProfile', '-Command',
      `Start-Process cmd -Verb RunAs -Wait -WindowStyle Hidden -ArgumentList '/c ${commands}'`], 120_000).catch(() => {}); // or the user said no
    return this.isOpen(ports);
  }
}

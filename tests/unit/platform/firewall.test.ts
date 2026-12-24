import { Firewall } from '@platform/electron/firewall';

const PORTS = [
  { name: 'PharmaSys Server', protocol: 'TCP' as const, port: 3001 },
  { name: 'PharmaSys Discovery', protocol: 'UDP' as const, port: 41234 },
];

/** Windows with its rules. `asAdmin`: whether they may be changed without a question; `agrees`: what the user answers. */
function windows({ asAdmin = false, agrees = true, rules = {} as Record<string, number> }) {
  const asked: string[] = [];
  const firewall = new Firewall(async (program, args) => {
    const line = [program, ...args].join(' ');
    if (line.includes(' show rule ')) {
      const port = rules[args[args.length - 1].slice('name='.length)];
      if (!port) throw new Error('No rules match');
      return `اسم القاعدة:   PharmaSys\r\nLocalPort:                            ${port}\r\nAction: Allow\r\n`;
    }
    if (program === 'powershell') asked.push(line);
    if (program === 'powershell' ? !agrees : !asAdmin) throw new Error('needs administrator rights');
    for (const [, name, port] of line.matchAll(/name="?(PharmaSys \w+)"? .*?localport=(\d+)/g)) rules[name] = Number(port);
    return 'Ok.';
  }, true);
  return { firewall, asked };
}

it('sees whether both ports are open', async () => {
  expect(await windows({}).firewall.isOpen(PORTS)).toBe(false);
  expect(await windows({ rules: { 'PharmaSys Server': 3001 } }).firewall.isOpen(PORTS)).toBe(false);
  expect(await windows({ rules: { 'PharmaSys Server': 30011, 'PharmaSys Discovery': 41234 } }).firewall.isOpen(PORTS)).toBe(false);
  expect(await windows({ rules: { 'PharmaSys Server': 3001, 'PharmaSys Discovery': 41234 } }).firewall.isOpen(PORTS)).toBe(true);
});

it('opens them without a question where it may', async () => {
  const { firewall, asked } = windows({ asAdmin: true });
  expect(await firewall.open(PORTS)).toBe(true);
  expect(asked).toEqual([]);
});

it('otherwise asks once for both', async () => {
  const { firewall, asked } = windows({});
  expect(await firewall.open(PORTS)).toBe(false);
  expect(await firewall.openAsAdministrator(PORTS)).toBe(true);
  expect(asked).toHaveLength(1);
  expect(await windows({ agrees: false }).firewall.openAsAdministrator(PORTS)).toBe(false);
});

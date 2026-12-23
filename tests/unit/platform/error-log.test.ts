import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { keepErrors } from '@platform/electron/error-log';

const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'errors-'));
const file = path.join(folder, 'errors.log');
const print = console.error;
const printed = jest.fn();

beforeAll(() => { console.error = printed; keepErrors(file); });
afterAll(() => { console.error = print; fs.rmSync(folder, { recursive: true }); });

it('keeps errors with the time and their stack, and still prints them', () => {
  const error = new Error('disk I/O error');
  console.error('[IPC Error]', error);
  expect(printed).toHaveBeenCalledWith('[IPC Error]', error);
  expect(fs.readFileSync(file, 'utf-8')).toMatch(/^\d{4}-\d\d-\d\dT\S+ \[IPC Error\] Error: disk I\/O error\n\s+at /);
});

it('does not grow without end', () => {
  fs.writeFileSync(file, 'x'.repeat(1_000_001));
  console.error('next');
  expect(fs.readFileSync(file, 'utf-8')).toMatch(/^\S+ next\n$/);
  expect(fs.statSync(`${file}.old`).size).toBe(1_000_001);
});

it('does not fail when nothing can be written', () => {
  fs.rmSync(folder, { recursive: true });
  expect(() => console.error('lost')).not.toThrow();
  fs.mkdirSync(folder);
});

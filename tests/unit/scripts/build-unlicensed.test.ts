/** scripts/build-unlicensed.js replaces one line of the compiled main process. */
import * as fs from 'fs';
import * as path from 'path';

const read = (file: string) => fs.readFileSync(path.resolve(__dirname, '../../..', file), 'utf-8');

it('finds the line it replaces', () => {
  const line = /LICENSED_LINE\s*=\s*"(.+)";/.exec(read('scripts/build-unlicensed.js'))![1];
  expect(read('src/platform/electron/main.ts').split(line)).toHaveLength(2);
});

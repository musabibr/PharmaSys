import * as fs from 'fs';
import * as path from 'path';
import { allPages, html } from '@/lib/print';

const nasty = `<img src=x onerror="alert('x')"> & Co`;

it('escapes everything that is put in', () => {
  expect(html`<td title="${nasty}">${nasty}</td>`.source).toBe(
    '<td title="&lt;img src=x onerror=&quot;alert(&#39;x&#39;)&quot;&gt; &amp; Co">&lt;img src=x onerror=&quot;alert(&#39;x&#39;)&quot;&gt; &amp; Co</td>');
});

it('keeps what html`` made, alone or in a list', () => {
  const rows = ['a', '<b>'].map((name) => html`<td>${name}</td>`);
  expect(html`<tr>${rows}</tr>${html`<hr>`}`.source).toBe('<tr><td>a</td><td>&lt;b&gt;</td></tr><hr>');
});

it('prints zero, and nothing for what is missing', () => {
  expect(html`${0}|${null}|${undefined}|${false}|${''}|${[]}`.source).toBe('0|||||');
});

it('is the only way pages and printouts write HTML', () => {
  const root = path.resolve(__dirname, '../../../src/renderer-react');
  const files = (fs.readdirSync(root, { recursive: true }) as string[]).filter((f) => /\.tsx?$/.test(f) && !f.startsWith('tours')); // tours show fixed texts only
  const unescaped = files.flatMap((file) => {
    const code = fs.readFileSync(path.join(root, file), 'utf-8');
    // A template that starts like HTML, but without the html`` tag in front.
    return [...code.matchAll(/(html)?`\s*<(?:!DOCTYPE|\/?[a-z][a-z0-9]*[\s>])[^`]{0,60}/gi)]
      .filter(([, tag]) => !tag && file !== 'lib/print.ts')
      .map(([text]) => `${file}: ${text.trim().slice(0, 60)}`);
  });
  expect(files.length).toBeGreaterThan(100);
  expect(unescaped).toEqual([]);
});

it('collects every page of a list', async () => {
  const all = Array.from({ length: 250 }, (_, i) => i);
  const load = jest.fn(async ({ page, limit }: { page: number; limit: number }) => ({
    data: all.slice((page - 1) * limit, page * limit), totalPages: Math.ceil(all.length / limit),
  }));
  expect(await allPages(load)).toEqual(all);
  expect(load).toHaveBeenCalledTimes(3);
  expect(await allPages(async () => ({ data: [], totalPages: 0 }))).toEqual([]);
});

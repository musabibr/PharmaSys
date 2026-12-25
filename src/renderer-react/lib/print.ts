import i18n from '@/i18n';
import { inPractice } from './practice';

/** Printable HTML. Only html`` makes it, so nothing gets into a printout unescaped. */
export class Html {
  constructor(readonly source: string) {}
}

/**
 * html`<td>${product.name}</td>`: everything put in is escaped. Other html``
 * stays as it is, lists are joined, and null, undefined and false leave nothing.
 */
export function html(parts: TemplateStringsArray, ...values: unknown[]): Html {
  return new Html(parts.reduce((source, part, i) => source + escaped(values[i - 1]) + part));
}

function escaped(value: unknown): string {
  if (value instanceof Html) return value.source;
  if (Array.isArray(value)) return value.map(escaped).join('');
  if (value === null || value === undefined || value === false) return '';
  return String(value).replace(/[&<>"']/g, (ch) => (
    ch === '&' ? '&amp;' : ch === '<' ? '&lt;' : ch === '>' ? '&gt;' : ch === '"' ? '&quot;' : '&#39;'
  ));
}

/** So that nobody takes a page from practice mode for real: a box on top, and a large word across every page. */
const practiceMark = (): Html | false => inPractice() && html`<div style="position:fixed;inset:0;display:flex;align-items:center;justify-content:center;font-size:110px;font-weight:800;opacity:0.1;transform:rotate(-30deg)">${i18n.t('PRACTICE')}</div>
    <div style="margin:0 0 4mm;padding:3mm;border:1mm solid #000;text-align:center;font-weight:800;font-size:18px;line-height:1.4">${i18n.t('PRACTICE. Nothing here is real.')}</div>`;

/** Every row of a list that is shown page by page: the server hands out at most 100 at a time. */
export async function allPages<T>(
  load: (page: { page: number; limit: number }) => Promise<{ data: T[]; totalPages: number }>
): Promise<T[]> {
  const rows: T[] = [];
  for (let page = 1, last = 1; page <= last; page++) {
    const result = await load({ page, limit: 100 });
    rows.push(...result.data);
    last = result.totalPages;
  }
  return rows;
}

/** The whole page, as it is printed or saved as a PDF, in the direction of the screens. */
export function paperPage(content: Html, { portrait = false } = {}): string {
  const dir = document.documentElement.dir || 'ltr';
  const align = dir === 'rtl' ? 'right' : 'left';
  return `<!DOCTYPE html><html dir="${dir}"><head><meta charset="utf-8"><style>
    body { font-family: 'Noto Kufi Arabic', system-ui, -apple-system, sans-serif; margin: 20px; font-size: ${dir === 'rtl' ? '13px' : '12px'}; ${dir === 'rtl' ? 'line-height: 1.7;' : ''} }
    h2, h3 { margin: 8px 0; }
    table { width: 100%; border-collapse: collapse; margin: 10px 0; }
    th, td { border: 1px solid #ccc; padding: 6px 8px; text-align: ${align}; }
    th { background: #f0f0f0; font-weight: 600; }
    .num { text-align: ${dir === 'rtl' ? 'left' : 'right'}; direction: ltr; unicode-bidi: isolate; }
    .summary { margin: 15px 0; padding: 10px; background: #f9f9f9; border: 1px solid #ddd; }
    .summary p { margin: 4px 0; }
    .header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 15px; border-bottom: 2px solid #333; padding-bottom: 10px; }
    .badge { display: inline-block; padding: 2px 6px; border-radius: 3px; font-size: 10px; }
    .badge-red { background: #fee2e2; color: #dc2626; }
    .badge-yellow { background: #fef3c7; color: #d97706; }
    .badge-green { background: #dcfce7; color: #16a34a; }
    @page { size: ${portrait ? 'A4 portrait' : 'landscape'}; margin: 10mm; }
    @media print { body { margin: 0; } }
  </style></head><body>${escaped(practiceMark())}${content.source}</body></html>`;
}

/** Prints a page that says itself how large its paper is, such as a receipt. */
export function printPage(page: Html): void {
  const frame = document.createElement('iframe');
  frame.style.cssText = 'position:fixed;left:-9999px;top:-9999px;width:0;height:0;border:0';
  document.body.appendChild(frame);
  const view = frame.contentWindow!;
  view.document.open();
  view.document.write(page.source);
  view.document.close();
  view.addEventListener('afterprint', () => frame.remove(), { once: true });
  setTimeout(() => view.print(), 250); // until its letters are there
}

/** Prints a page through a hidden frame. */
export function printHtml(content: Html, options?: { portrait?: boolean }) {
  const iframe = document.createElement('iframe');
  iframe.style.display = 'none';
  document.body.appendChild(iframe);
  const doc = iframe.contentDocument!;
  doc.open();
  doc.write(paperPage(content, options));
  doc.close();
  iframe.contentWindow!.focus();
  iframe.contentWindow!.print();
  setTimeout(() => document.body.removeChild(iframe), 1500);
}

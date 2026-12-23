import ar from './ar.json';
import serverAr from './server-ar.json';

/**
 * The server writes its messages in English. server-ar.json has the Arabic for
 * them, and for the names of fields, records and states that they contain;
 * {{1}}, {{2}}, … stand for values. tests/unit/renderer/server-messages.test.ts
 * finds messages without an Arabic text.
 */
const texts = new Map(Object.entries(serverAr));

const patterns = [...texts].filter(([english]) => english.includes('{{')).map(([english, arabic]) => {
  const [first, ...rest] = english.split(/\{\{(\d+)\}\}/); // text, number, text, number, text …
  const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return {
    pattern: new RegExp(`^${literal(first)}${rest.map((part, i) => (i % 2 ? literal(part) : '(.+?)')).join('')}$`, 's'),
    numbers: rest.filter((_, i) => i % 2 === 0),
    arabic,
    detail: english.length,
  };
}).sort((a, b) => b.detail - a.detail); // "Payment {{1}} is …" before "{{1}} is …"

function fromPattern(message: string): string | undefined {
  for (const { pattern, numbers, arabic } of patterns) {
    const values = pattern.exec(message);
    if (!values) continue;
    return arabic.replace(/\{\{(\d+)\}\}/g, (_, number: string) => {
      const value = values[numbers.indexOf(number) + 1];
      return texts.get(value) ?? fromPattern(value) ?? value;
    });
  }
  return undefined;
}

/** The Arabic for a message from the server, or the message itself. */
export function serverMessageInArabic(message: string): string {
  return texts.get(message) ?? (ar as Record<string, string>)[message] ?? fromPattern(message) ?? message;
}

import { Validate } from '../../common/validation';

/**
 * "Any of these columns contains this text", as a condition and its parameters.
 * The text is matched as typed: "%" and "_" are wildcards to SQL, so they are
 * escaped, and the condition says so (without ESCAPE, searching "5%" looks for
 * a backslash and finds nothing).
 */
export function containsText(columns: readonly string[], text: unknown): { sql: string; params: string[] } {
  const like = `%${Validate.escapeLike(String(text).trim().slice(0, 100))}%`;
  return {
    sql: `(${columns.map((column) => `${column} LIKE ? ESCAPE '\\'`).join(' OR ')})`,
    params: columns.map(() => like),
  };
}

/**
 * A barcode scanner is a keyboard to the computer. It is told apart by its
 * speed: it types a whole number in the time a person needs for one key.
 */
const NEXT_KEY_MS = 50;
const SHORTEST = 6;
/** Without Enter at its end a number has to be this long, as nobody types that fast. */
const SHORTEST_WITHOUT_ENTER = 8;

export class ScanReader {
  private text = '';
  private last = -Infinity;

  /** Takes the next key. `starts`: it may be the first one of a scan. `code`: it was the last one. */
  key(key: string, at: number): { starts: boolean; code: string | null } {
    const goesOn = at - this.last <= NEXT_KEY_MS;
    const typed = goesOn ? this.text : '';
    this.last = at;
    if (key.length === 1) {
      this.text = typed + key;
      return { starts: !typed, code: null };
    }
    if (key === 'Shift') return { starts: false, code: null }; // before a capital letter
    this.text = '';
    const ends = (key === 'Enter' || key === 'Tab') && typed.length >= SHORTEST;
    return { starts: false, code: ends ? typed.trim() : null };
  }

  /** The code that nothing has followed for a while, from a scanner that doesn't send Enter. */
  silence(): string | null {
    const code = this.text;
    this.text = '';
    return code.length >= SHORTEST_WITHOUT_ENTER && /^\d+$/.test(code) ? code : null;
  }
}

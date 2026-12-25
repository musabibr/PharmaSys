import { html, type Html } from './print';

/** Code 128: the widths of three bars and the spaces after them, for each value. */
export const PATTERNS = (
  '212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 123122 123221 '
  + '223211 221132 221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 232121 111323 131123 131321 '
  + '112313 132113 132311 211313 231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 213311 213131 '
  + '311123 311321 331121 312113 312311 332111 314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 112412 122114 '
  + '122411 142112 142211 241211 221114 413111 241112 134111 111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 '
  + '214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 114131 311141 411131 211412 211214 211232 2331112'
).split(' ');
const START = 105; // of set C, which has two digits to a pattern
const STOP = 106;

/** The widths of the bars and spaces for an even number of digits. */
export function barWidths(digits: string): number[] {
  const values = [START, ...(digits.match(/\d\d/g) ?? []).map(Number)];
  const check = values.reduce((sum, value, i) => sum + value * Math.max(1, i), 0) % 103;
  return [...values, check, STOP].flatMap((value) => [...PATTERNS[value]].map(Number));
}

/** Scanners need this much white on both sides. */
const QUIET = 10;
const DOT_MM = 25.4 / 203;

/** The bars, three dots of a receipt printer to the narrowest one, or two for a long number. */
export function barcodeSvg(digits: string): Html {
  let x = QUIET;
  let bars = '';
  barWidths(digits).forEach((width, i) => {
    if (i % 2 === 0) bars += `M${x} 0h${width}v1h-${width}z`;
    x += width;
  });
  const width = x + QUIET;
  const mm = width * DOT_MM * (digits.length > 12 ? 2 : 3);
  return html`<svg viewBox="0 0 ${width} 1" preserveAspectRatio="none" shape-rendering="crispEdges" style="width:${mm.toFixed(3)}mm;height:10mm"><path d="${bars}"/></svg>`;
}

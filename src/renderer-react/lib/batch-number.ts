import { todayLocalISO } from '../../core/common/dates';

const KEY = 'pharmasys_batch_numbers';
/** The last number given out. Kept on this device, so that all screens go on counting, also after a restart. */
let last = { day: '', n: 0 };

function stored(): typeof last {
  try {
    const value = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<typeof last> | null;
    return { day: String(value?.day ?? ''), n: Math.max(0, Math.floor(Number(value?.n) || 0)) };
  } catch {
    return { day: '', n: 0 };
  }
}

/** A default batch number, BN-YYYYMMDD-001 and up. A product can't have the same number twice. */
export function nextBatchNumber(): string {
  const day = todayLocalISO().replace(/-/g, '');
  const n = 1 + Math.max(...[last, stored()].map(x => (x.day === day ? x.n : 0)));
  last = { day, n };
  try { localStorage.setItem(KEY, JSON.stringify(last)); } catch { /* counted until the app closes */ }
  return `BN-${day}-${String(n).padStart(3, '0')}`;
}

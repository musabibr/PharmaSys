import { useEffect } from 'react';
import { isUserHere } from '@/hooks/useIdleLock';
import { useStable } from '@/hooks/useStable';
import { ScanReader } from './scanner';

const SILENCE_MS = 120;
const BOXES = 'input, textarea, select, [contenteditable]';

/** Is another window open on top? */
const isCovered = (own?: HTMLElement | null) => ([...document.querySelectorAll('[role="dialog"], [role="alertdialog"]')].pop() ?? null) !== (own ?? null);

/** Puts a box back to what was in it. Through the browser's own setter, or React doesn't notice. */
function restore(box: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  const type = box instanceof HTMLTextAreaElement ? HTMLTextAreaElement : HTMLInputElement;
  Object.getOwnPropertyDescriptor(type.prototype, 'value')!.set!.call(box, value);
  box.dispatchEvent(new Event('input', { bubbles: true }));
}

/**
 * Hears the barcode scanner wherever the cursor is, and takes what it wrote out
 * of the box the cursor was in. Letters that are typed outside of any box go
 * into `search`. Both stop while a window is open, which has boxes of its own,
 * unless it is the window that listens: `own`.
 */
export function useScanner(onScan: (code: string) => void, search: React.RefObject<HTMLInputElement>, own?: React.RefObject<HTMLElement>): void {
  const scanned = useStable(onScan);
  useEffect(() => {
    const reader = new ScanReader();
    let before: { box: HTMLInputElement | HTMLTextAreaElement; value: string } | null = null;
    let silence: ReturnType<typeof setTimeout> | undefined;

    const done = (code: string) => {
      if (before?.box.isConnected) restore(before.box, before.value);
      before = null;
      scanned(code);
    };

    const onKey = (e: KeyboardEvent) => {
      clearTimeout(silence);
      if (e.ctrlKey || e.altKey || e.metaKey || isCovered(own?.current) || !isUserHere()) return;
      if (e.repeat) { reader.silence(); return; } // a key that is held down is as fast as a scanner
      const box = document.activeElement;
      const { starts, code } = reader.key(e.key, e.timeStamp);
      if (code) {
        // Neither the button nor the form the cursor is in gets this Enter.
        e.preventDefault();
        e.stopPropagation();
        done(code);
        return;
      }
      if (e.key.length !== 1) return;
      const isBox = box instanceof HTMLElement && box.matches(BOXES);
      if (!isBox && e.key !== ' ') search.current?.focus();
      if (starts) {
        const typedInto = isBox ? box : search.current;
        before = typedInto instanceof HTMLInputElement || typedInto instanceof HTMLTextAreaElement ? { box: typedInto, value: typedInto.value } : null;
      }
      silence = setTimeout(() => { const alone = reader.silence(); if (alone) done(alone); }, SILENCE_MS);
    };

    document.addEventListener('keydown', onKey, true);
    return () => { clearTimeout(silence); document.removeEventListener('keydown', onKey, true); };
  }, [scanned, search, own]);
}

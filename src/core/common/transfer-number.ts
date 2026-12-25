/** The number of a bank transfer, from the message that the customer shows. */
import { toAsciiDigits } from './dates';

/** One way of writing it: 0–9, and without the spaces of the message. */
export const transferNumber = (typed: string | null | undefined): string => toAsciiDigits(typed ?? '').replace(/\s+/g, '');

/** Not "0", "123" or "-", which is what is typed when there is no number at hand. */
export const isTransferNumber = (typed: string | null | undefined): boolean => /\d/.test(transferNumber(typed)) && transferNumber(typed).length >= 5;

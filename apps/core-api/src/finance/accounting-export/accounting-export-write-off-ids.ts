/** The counter booking carries this id suffix; the original entry keeps the write-off id. */
export const REVERSAL_SUFFIX = ':reversal';

/** A write-off lowers the sum of a run; its counter booking adds it back. */
export function signedWriteOffAmount(
  amount: string,
  isReversal: boolean,
): string {
  return `${isReversal ? '' : '-'}${amount}`;
}

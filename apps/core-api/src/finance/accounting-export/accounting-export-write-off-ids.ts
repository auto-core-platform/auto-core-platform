import { Prisma } from '@prisma/client';

/** The counter booking carries this id suffix; the original entry keeps the write-off id. */
export const REVERSAL_SUFFIX = ':reversal';

/**
 * A write-off lowers the sum of a run; its counter booking adds it back. Money received on a written-off receivable
 * is a negative write-off and counts the other way round (AUT-4237).
 */
export function signedWriteOffAmount(
  amount: string,
  isReversal: boolean,
): string {
  const value = new Prisma.Decimal(amount);
  return (isReversal ? value : value.negated()).toFixed(2);
}

import { Prisma } from '@prisma/client';

/** A count is conspicuous when it is off the quantity at opening by more than this share (50 %) ... */
const TOLERANCE_SHARE = new Prisma.Decimal('0.5');
/** ... and by more than this many units, so a count against an empty bin is not flagged for a unit or two. */
const MIN_ABSOLUTE_DEVIATION = new Prisma.Decimal(1);

/**
 * Whether the latest count of a line looks like a typing error: the deviation from the quantity at opening
 * exceeds the tolerance. The same quantity entered twice in a row confirms it, so the counter is asked once.
 * Computed on the server so a blind count never has to send the expected quantity to the counter.
 */
export function isCountImplausible(
  expected: Prisma.Decimal,
  entries: readonly { quantity: Prisma.Decimal }[],
): boolean {
  const latest = entries[entries.length - 1];
  if (!latest) {
    return false;
  }
  const previous = entries[entries.length - 2];
  if (previous && previous.quantity.equals(latest.quantity)) {
    return false;
  }
  const deviation = latest.quantity.minus(expected).abs();
  return (
    deviation.greaterThan(MIN_ABSOLUTE_DEVIATION) &&
    deviation.greaterThan(expected.times(TOLERANCE_SHARE))
  );
}

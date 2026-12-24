import type { Prisma } from '@prisma/client';

export interface SettledLineQuantities {
  shipped_qty: Prisma.Decimal;
  received_qty: Prisma.Decimal;
  returned_qty: Prisma.Decimal;
  returning_qty: Prisma.Decimal;
  missing_qty: Prisma.Decimal;
  lost_qty: Prisma.Decimal;
}

/** Shipped quantity that can still be received or reported: not booked, returning, under clarification or written off. */
export function unreceivedQty(line: SettledLineQuantities): Prisma.Decimal {
  return line.shipped_qty
    .minus(line.received_qty)
    .minus(line.returned_qty)
    .minus(line.returning_qty)
    .minus(line.missing_qty)
    .minus(line.lost_qty);
}

/** Every shipped unit is received, back on the shelf or written off. */
export function isLineSettled(
  line: Omit<SettledLineQuantities, 'missing_qty' | 'returning_qty'>,
): boolean {
  return line.received_qty
    .plus(line.returned_qty)
    .plus(line.lost_qty)
    .eq(line.shipped_qty);
}

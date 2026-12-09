import { BadRequestException } from '@nestjs/common';

/**
 * Upper bound for a single stock quantity (receive, adjust, move, count entry).
 * Plausibility cap far below the numeric(10,3) column limit (9,999,999.999), so
 * oversized input is rejected with 400 instead of a database overflow (500).
 */
export const MAX_STOCK_QUANTITY_PER_BOOKING = 100_000;

/** Throws 400 `STOCK_QUANTITY_TOO_LARGE` when |quantity| exceeds the per-booking cap. */
export function assertStockQuantityWithinLimit(quantity: number): void {
  if (Math.abs(quantity) > MAX_STOCK_QUANTITY_PER_BOOKING) {
    throw new BadRequestException({
      code: 'STOCK_QUANTITY_TOO_LARGE',
      message: `Quantity must not exceed ${MAX_STOCK_QUANTITY_PER_BOOKING} per booking.`,
      max: String(MAX_STOCK_QUANTITY_PER_BOOKING),
    });
  }
}

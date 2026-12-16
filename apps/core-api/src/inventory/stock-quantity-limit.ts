import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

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

/** Largest on-hand quantity of `inventory_stocks.quantity_on_hand` (numeric(10,3)). */
export const MAX_STOCK_QUANTITY_ON_HAND = '9999999.999';

/**
 * Throws 400 `STOCK_QUANTITY_LIMIT_EXCEEDED` when a booking would lift the stock
 * of one bin above the column limit (instead of a database overflow, 500).
 */
export function assertResultingStockWithinColumnLimit(
  current: Prisma.Decimal.Value,
  delta: Prisma.Decimal.Value,
): void {
  if (new Prisma.Decimal(current).plus(delta).gt(MAX_STOCK_QUANTITY_ON_HAND)) {
    throw new BadRequestException({
      code: 'STOCK_QUANTITY_LIMIT_EXCEEDED',
      message: `Stock at a bin must not exceed ${MAX_STOCK_QUANTITY_ON_HAND}.`,
      max: MAX_STOCK_QUANTITY_ON_HAND,
    });
  }
}

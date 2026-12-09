import { BadRequestException } from '@nestjs/common';

/**
 * Plausibility cap for one part request. Far below the numeric(10,3) column limit, so a typo
 * (e.g. 100000000) is rejected with 400 instead of a database overflow (500).
 */
export const MAX_PART_REQUEST_QTY = 999;

/** Throws 400 `PART_REQUEST_QTY_TOO_LARGE` when the requested quantity exceeds the cap. */
export function assertPartRequestQtyWithinLimit(qty: number): void {
  if (qty > MAX_PART_REQUEST_QTY) {
    throw new BadRequestException({
      code: 'PART_REQUEST_QTY_TOO_LARGE',
      message: `Quantity must not exceed ${MAX_PART_REQUEST_QTY}.`,
      max: MAX_PART_REQUEST_QTY,
    });
  }
}

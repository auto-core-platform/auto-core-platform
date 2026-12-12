import { BadRequestException } from '@nestjs/common';

/** Largest quantity the Decimal(10,3) qty columns can hold. */
export const STOCK_TRANSFER_MAX_QTY = 9_999_999.999;

/** Throws 400 `STOCK_TRANSFER_QTY_TOO_LARGE` when a line quantity exceeds the column limit. */
export function assertStockTransferQtysWithinLimit(
  quantities: ReadonlyArray<number | undefined>,
): void {
  if (
    quantities.some((qty) => qty !== undefined && qty > STOCK_TRANSFER_MAX_QTY)
  ) {
    throw new BadRequestException({
      code: 'STOCK_TRANSFER_QTY_TOO_LARGE',
      message: `Quantity must not exceed ${STOCK_TRANSFER_MAX_QTY}.`,
      max: STOCK_TRANSFER_MAX_QTY,
    });
  }
}

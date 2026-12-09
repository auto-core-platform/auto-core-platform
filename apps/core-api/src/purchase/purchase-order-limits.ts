import { BadRequestException } from '@nestjs/common';

/** Plausibility caps, below the numeric(10,3) / numeric(10,2) column limits (AUT-1571). */
export const MAX_PURCHASE_ORDER_QTY = 99999;
export const MAX_PURCHASE_ORDER_UNIT_COST = 99999.99;

function assertWithinLimit(
  value: number | undefined,
  max: number,
  code: string,
): void {
  if (value !== undefined && Math.abs(value) > max) {
    throw new BadRequestException({
      code,
      message: `Value must not exceed ${max}.`,
      max,
    });
  }
}

/** Throws 400 with a field-specific code instead of a database overflow (500). */
export function assertPurchaseOrderItemsWithinLimits(
  items: { quantity?: number; unitCost?: number }[],
): void {
  for (const item of items) {
    assertWithinLimit(
      item.quantity,
      MAX_PURCHASE_ORDER_QTY,
      'PURCHASE_ORDER_QTY_TOO_LARGE',
    );
    assertWithinLimit(
      item.unitCost,
      MAX_PURCHASE_ORDER_UNIT_COST,
      'PURCHASE_ORDER_UNIT_COST_TOO_LARGE',
    );
  }
}

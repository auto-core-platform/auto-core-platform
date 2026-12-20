import { NotFoundException } from '@nestjs/common';

export const PURCHASE_ORDER_NOT_FOUND_CODE = 'PURCHASE_ORDER_NOT_FOUND';

/** 404 with a stable code; the message carries no requested ID (the client translates the code). */
export function purchaseOrderNotFound(): NotFoundException {
  return new NotFoundException({
    code: PURCHASE_ORDER_NOT_FOUND_CODE,
    message: 'Purchase order not found.',
  });
}

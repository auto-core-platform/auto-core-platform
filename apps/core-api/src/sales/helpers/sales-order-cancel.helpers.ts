import { ConflictException } from '@nestjs/common';
import { SalesOrderStatus } from '@prisma/client';

export const SALES_ORDER_CANCELLED_CODE = 'SALES_ORDER_CANCELLED';

export const SALES_ORDER_CANCELLED_MESSAGE = 'The sales order is cancelled.';

/** Statuses without an open obligation: invoiced, cancelled or a rejected quote. */
export const SALES_ORDER_CLOSED_STATUSES: SalesOrderStatus[] = [
  SalesOrderStatus.INVOICED,
  SalesOrderStatus.CANCELLED,
  SalesOrderStatus.QUOTE_REJECTED,
];

export function orderIsCancelled() {
  return new ConflictException({
    code: SALES_ORDER_CANCELLED_CODE,
    message: SALES_ORDER_CANCELLED_MESSAGE,
  });
}

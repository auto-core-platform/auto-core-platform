import { ConflictException } from '@nestjs/common';
import { SalesOrderStatus } from '@prisma/client';

export const SALES_ORDER_CANCELLED_CODE = 'SALES_ORDER_CANCELLED';

export const SALES_ORDER_CANCELLED_MESSAGE = 'The sales order is cancelled.';

/** AUT-4534: stored cancel reason of an order whose delivered goods all came back before billing. */
export const SALES_ORDER_FULLY_RETURNED_REASON = 'vollständig zurückgegeben';

/** Statuses without an open obligation: invoiced, cancelled or a rejected quote. */
export const SALES_ORDER_CLOSED_STATUSES: SalesOrderStatus[] = [
  SalesOrderStatus.INVOICED,
  SalesOrderStatus.CANCELLED,
  SalesOrderStatus.QUOTE_REJECTED,
];

export function orderAlreadyDelivered(): ConflictException {
  return new ConflictException({
    code: 'SALES_ORDER_ALREADY_DELIVERED',
    message:
      'The order is already handed over. Only its notes can still be changed.',
  });
}

/** AUT-4530: a delivered order is still open for billing, so it is not one of the closed statuses. */
export function assertNotDelivered(status: SalesOrderStatus): void {
  if (status === SalesOrderStatus.DELIVERED) throw orderAlreadyDelivered();
}

export function orderIsCancelled() {
  return new ConflictException({
    code: SALES_ORDER_CANCELLED_CODE,
    message: SALES_ORDER_CANCELLED_MESSAGE,
  });
}

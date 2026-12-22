import { SalesOrderStatus, type Prisma } from '@prisma/client';

export const SALES_ORDER_CANCELLED_CODE = 'SALES_ORDER_CANCELLED';

export const SALES_ORDER_CANCELLED_MESSAGE = 'The sales order is cancelled.';

/** Statuses without an open obligation: invoiced or cancelled. */
export const SALES_ORDER_CLOSED_STATUSES: SalesOrderStatus[] = [
  SalesOrderStatus.INVOICED,
  SalesOrderStatus.CANCELLED,
];

/**
 * Row lock on the order until the transaction ends. Cancelling and creating an invoice take it first and
 * read the order afterwards, so neither can miss the other.
 */
export async function lockSalesOrderRow(
  tx: Prisma.TransactionClient,
  tenantId: string,
  salesOrderId: string,
): Promise<void> {
  await tx.salesOrder.updateMany({
    where: { id: salesOrderId, tenant_id: tenantId },
    data: { updatedAt: new Date() },
  });
}

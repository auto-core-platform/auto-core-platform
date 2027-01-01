import { ConflictException } from '@nestjs/common';
import { InvoiceStatus, SalesOrderStatus } from '@prisma/client';

export const SALES_ORDER_NUMBER_LOCKED_CODE = 'SALES_ORDER_NUMBER_LOCKED';

/**
 * AUT-4910: the customer's order number an update stores; undefined keeps the stored one. It belongs to the invoice
 * recipient, so a new recipient starts without it unless the request names one (as on a workshop order).
 */
export function nextSalesOrderNumber(
  sent: string | null | undefined,
  recipientChanges: boolean,
): string | null | undefined {
  if (sent !== undefined) return sent?.trim() || null;
  return recipientChanges ? null : undefined;
}

/** The invoice froze the number, so only an unchanged one passes once it is issued; delivery does not lock it. */
export function assertSalesOrderNumberEditable(
  order: {
    status: SalesOrderStatus;
    payer_order_number?: string | null;
    invoice?: { status?: InvoiceStatus } | null;
  },
  next: string | null | undefined,
): void {
  if (next === undefined || next === (order.payer_order_number ?? null)) return;
  const issued =
    order.status === SalesOrderStatus.INVOICED ||
    (!!order.invoice?.status && order.invoice.status !== InvoiceStatus.DRAFT);
  if (issued) {
    throw new ConflictException({
      code: SALES_ORDER_NUMBER_LOCKED_CODE,
      message:
        "The invoice is issued, so the customer's order number can no longer be changed.",
    });
  }
}

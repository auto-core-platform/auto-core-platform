import type { Prisma } from '@prisma/client';

/**
 * The day of the last receipt that still stands for an order line or a supplier's part; the return window
 * counts from it. Null when no receipt is known.
 */
export async function lastReceivedDay(
  tx: Prisma.TransactionClient,
  tenantId: string,
  of: { orderLineId: string } | { vendorId: string; catalogItemId: string },
): Promise<string | null> {
  const line = await tx.purchaseReceiptLine.findFirst({
    where: {
      tenant_id: tenantId,
      receipt: { reversed_at: null },
      ...('orderLineId' in of
        ? { purchase_order_item_id: of.orderLineId }
        : {
            purchase_order_item: {
              catalog_item_id: of.catalogItemId,
              purchase_order: { vendor_id: of.vendorId },
            },
          }),
    },
    orderBy: { receipt: { received_on: 'desc' } },
    select: { receipt: { select: { received_on: true } } },
  });
  return line?.receipt.received_on.toISOString().slice(0, 10) ?? null;
}

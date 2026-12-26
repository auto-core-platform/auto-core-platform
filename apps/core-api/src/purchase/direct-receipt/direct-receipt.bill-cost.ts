import { PurchaseInvoiceStatus, type Prisma } from '@prisma/client';

/** Bill lines of order lines that were received without a price (AUT-4595). */
async function findUnpricedBillLines(
  tx: Prisma.TransactionClient,
  tenantId: string,
  invoiceId: string,
) {
  const lines = await tx.purchaseInvoiceLine.findMany({
    where: {
      tenant_id: tenantId,
      purchase_invoice_id: invoiceId,
      purchase_order_item: { price_missing_at_receipt: true },
    },
    select: { purchase_order_item_id: true, unit_price: true },
  });
  return lines.flatMap((line) =>
    line.purchase_order_item_id
      ? [{ itemId: line.purchase_order_item_id, price: line.unit_price }]
      : [],
  );
}

/** A posted bill sets the cost that was only estimated at the receipt. */
export async function applyBilledCosts(
  tx: Prisma.TransactionClient,
  tenantId: string,
  invoiceId: string,
): Promise<void> {
  for (const line of await findUnpricedBillLines(tx, tenantId, invoiceId)) {
    await tx.purchaseOrderItem.updateMany({
      where: { id: line.itemId, tenant_id: tenantId },
      data: { unit_cost: line.price, cost_estimated: false },
    });
    // Goods still waiting in the job tote are issued at the billed price.
    await tx.partsReservation.updateMany({
      where: {
        tenant_id: tenantId,
        purchase_order_item_id: line.itemId,
        quantity_consumed: 0,
      },
      data: { tote_cost_basis: line.price },
    });
  }
}

/** A cancelled bill leaves the price, but it counts as estimated again unless another posted bill holds it. */
export async function markCostsEstimatedAgain(
  tx: Prisma.TransactionClient,
  tenantId: string,
  invoiceId: string,
): Promise<void> {
  for (const line of await findUnpricedBillLines(tx, tenantId, invoiceId)) {
    await tx.purchaseOrderItem.updateMany({
      where: {
        id: line.itemId,
        tenant_id: tenantId,
        purchase_invoice_lines: {
          none: {
            purchase_invoice_id: { not: invoiceId },
            // A counter-entry and the bill it reverses hold no price.
            purchase_invoice: {
              status: PurchaseInvoiceStatus.POSTED,
              reverses_invoice_id: null,
              reversals: { none: {} },
            },
          },
        },
      },
      data: { cost_estimated: true },
    });
  }
}

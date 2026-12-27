import { Prisma, PurchaseOrderStatus } from '@prisma/client';
import type { AtpService } from '../../inventory/atp.service.js';
import { determinePostReceiptStatus } from '../purchase-receipt.helpers.js';

import { holdForJob } from './supplier-return-job-slice.js';

import Decimal = Prisma.Decimal;

/**
 * Units kept open for a redelivery are accepted after all: they count on the order line, and the order
 * gets the status that follows from its lines. A job that waits for them gets them held in their bin.
 */
export async function acceptKeptOpenUnits(
  tx: Prisma.TransactionClient,
  scope: { tenantId: string; siteId: string },
  line: {
    id: string;
    purchase_order_item_id: string | null;
    uncounted_quantity: Prisma.Decimal;
  },
  quantity: Prisma.Decimal,
  into: { atp: AtpService; catalogItemId: string; locationId: string },
): Promise<void> {
  const { tenantId } = scope;
  const accepted = Decimal.min(line.uncounted_quantity, quantity);
  if (!line.purchase_order_item_id || accepted.lte(0)) return;
  const item = await tx.purchaseOrderItem.findFirst({
    where: { id: line.purchase_order_item_id, tenant_id: tenantId },
    select: {
      quantity: true,
      quantity_received: true,
      purchase_order_id: true,
    },
  });
  if (!item) return;
  await tx.supplierReturnLine.updateMany({
    where: { id: line.id, tenant_id: tenantId },
    data: { uncounted_quantity: { decrement: accepted } },
  });
  // A redelivery may have filled the line in the meantime.
  const open = Decimal.max(item.quantity.sub(item.quantity_received), 0);
  const counted = Decimal.min(accepted, open);
  await tx.purchaseOrderItem.updateMany({
    where: { id: line.purchase_order_item_id, tenant_id: tenantId },
    data: { quantity_received: { increment: counted } },
  });
  if (counted.gt(0)) {
    await holdForJob(tx, into.atp, scope, {
      orderLineId: line.purchase_order_item_id,
      catalogItemId: into.catalogItemId,
      locationId: into.locationId,
      quantity: counted,
    });
  }
  await refreshOrderStatus(tx, scope, item.purchase_order_id);
}

async function refreshOrderStatus(
  tx: Prisma.TransactionClient,
  { tenantId, siteId }: { tenantId: string; siteId: string },
  orderId: string,
): Promise<void> {
  const order = await tx.purchaseOrder.findFirst({
    where: { id: orderId, tenant_id: tenantId, site_id: siteId },
    select: {
      status: true,
      items: { select: { quantity: true, quantity_received: true } },
    },
  });
  const receivable: PurchaseOrderStatus[] = [
    PurchaseOrderStatus.SENT,
    PurchaseOrderStatus.PARTIAL,
  ];
  if (!order || !receivable.includes(order.status)) return;
  // `update`, not `updateMany`: the realtime extension announces the order with its site.
  await tx.purchaseOrder.update({
    where: { id: orderId },
    data: { status: determinePostReceiptStatus(order.items, order.status) },
    select: { id: true, site_id: true },
  });
}

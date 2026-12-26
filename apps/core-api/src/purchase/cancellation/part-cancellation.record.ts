import { SalesPartCancelDecision, type Prisma } from '@prisma/client';
import {
  isAbandonedLine,
  openQuantity,
  type CancellationLine,
} from './part-cancellation.rules.js';

type RecordedLine = CancellationLine & {
  id: string;
  purchase_order_id: string;
  catalog_item: { sku: string; name: string };
};

type RecordData = Omit<
  Prisma.PurchaseLineCancellationUncheckedUpdateInput,
  'tenant_id' | 'purchase_order_id' | 'purchase_order_item_id'
>;

/** Creates or updates the cancellation of a line, keeping the article and quantity for later. */
export async function writeCancellation(
  tx: Prisma.TransactionClient,
  tenantId: string,
  line: RecordedLine,
  data: RecordData,
): Promise<void> {
  const snapshot = {
    part_label: `${line.catalog_item.sku} · ${line.catalog_item.name}`,
    quantity: openQuantity(line),
  };
  await tx.purchaseLineCancellation.upsert({
    where: {
      tenant_id_purchase_order_item_id: {
        tenant_id: tenantId,
        purchase_order_item_id: line.id,
      },
    },
    create: {
      ...(data as Prisma.PurchaseLineCancellationUncheckedCreateInput),
      ...snapshot,
      tenant_id: tenantId,
      purchase_order_id: line.purchase_order_id,
      purchase_order_item_id: line.id,
    },
    update: { ...data, ...snapshot },
  });
}

/** Answers the question on the customer order (AUT-4512) once the parts department acted on the line. */
export async function recordSalesDecision(
  tx: Prisma.TransactionClient,
  tenantId: string,
  line: CancellationLine & { id: string },
  decision: SalesPartCancelDecision,
): Promise<void> {
  if (!line.sales_order_id || !isAbandonedLine(line)) return;
  await tx.purchaseOrderItem.updateMany({
    where: { id: line.id, tenant_id: tenantId },
    data: {
      sales_cancel_decision: decision,
      sales_cancel_decided_at: new Date(),
    },
  });
}

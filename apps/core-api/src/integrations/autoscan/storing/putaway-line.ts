import { Prisma, PutawayLineStatus } from '@prisma/client';
import { ConflictError } from '../../../common/errors/application-errors.js';

import Decimal = Prisma.Decimal;

/** The receiving bin a receipt of this line books into: the bin of its open put-away line, else the site's. */
export async function receivingBinFor(
  tx: Prisma.TransactionClient,
  tenantId: string,
  purchaseOrderItemId: string,
  siteBinId: string,
): Promise<string> {
  const open = await tx.putawayLine.findFirst({
    where: {
      tenant_id: tenantId,
      purchase_order_item_id: purchaseOrderItemId,
      status: PutawayLineStatus.OPEN,
    },
    select: { receiving_bin_id: true },
  });
  return open?.receiving_bin_id ?? siteBinId;
}

/**
 * Adds a receipt into the receiving bin to the line's put-away line, creating it with the first one. A line that
 * was `DONE` is open again. Runs under the advisory lock of the purchase order line.
 */
export async function addReceived(
  tx: Prisma.TransactionClient,
  input: {
    tenantId: string;
    siteId: string;
    purchaseOrderItemId: string;
    catalogItemId: string;
    receivingBinId: string;
    quantity: Decimal;
  },
): Promise<void> {
  const existing = await tx.putawayLine.findFirst({
    where: {
      tenant_id: input.tenantId,
      purchase_order_item_id: input.purchaseOrderItemId,
    },
  });
  if (!existing) {
    await tx.putawayLine.create({
      data: {
        tenant_id: input.tenantId,
        site_id: input.siteId,
        purchase_order_item_id: input.purchaseOrderItemId,
        catalog_item_id: input.catalogItemId,
        receiving_bin_id: input.receivingBinId,
        quantity_received: input.quantity,
      },
    });
    return;
  }
  await guardedUpdate(tx, existing, {
    quantity_received: existing.quantity_received.add(input.quantity),
    receiving_bin_id: input.receivingBinId,
    status: PutawayLineStatus.OPEN,
  });
}

/** What is received into the receiving bin but not yet stored, or null for a line without put-away. */
export async function notYetStored(
  tx: Prisma.TransactionClient,
  tenantId: string,
  purchaseOrderItemId: string,
): Promise<{ open: Decimal; receivingBinId: string } | null> {
  const line = await tx.putawayLine.findFirst({
    where: { tenant_id: tenantId, purchase_order_item_id: purchaseOrderItemId },
    select: {
      quantity_received: true,
      quantity_stored: true,
      receiving_bin_id: true,
    },
  });
  return line
    ? {
        open: line.quantity_received.sub(line.quantity_stored),
        receivingBinId: line.receiving_bin_id,
      }
    : null;
}

/** A receipt reversal takes back `quantity` of what sits in the receiving bin: the line shrinks with it. */
export async function lowerReceived(
  tx: Prisma.TransactionClient,
  tenantId: string,
  purchaseOrderItemId: string,
  quantity: Decimal,
): Promise<void> {
  const line = await tx.putawayLine.findFirst({
    where: { tenant_id: tenantId, purchase_order_item_id: purchaseOrderItemId },
  });
  if (!line || quantity.lte(0)) {
    return;
  }
  const received = line.quantity_received.sub(quantity);
  await guardedUpdate(tx, line, {
    quantity_received: received,
    status: received.lte(line.quantity_stored)
      ? PutawayLineStatus.DONE
      : PutawayLineStatus.OPEN,
  });
}

/** Updates only while the totals are the ones that were read: a concurrent put-away makes this a conflict. */
async function guardedUpdate(
  tx: Prisma.TransactionClient,
  line: {
    id: string;
    tenant_id: string;
    quantity_received: Decimal;
    quantity_stored: Decimal;
  },
  data: Prisma.PutawayLineUpdateManyMutationInput,
): Promise<void> {
  const result = await tx.putawayLine.updateMany({
    where: {
      id: line.id,
      tenant_id: line.tenant_id,
      quantity_received: line.quantity_received,
      quantity_stored: line.quantity_stored,
    },
    data,
  });
  if (result.count === 0) {
    throw new ConflictError('The put-away line changed. Try again.');
  }
}

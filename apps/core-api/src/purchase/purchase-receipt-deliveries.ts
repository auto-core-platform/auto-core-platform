import { Prisma, SupplierReturnReason } from '@prisma/client';

import Decimal = Prisma.Decimal;

export const DELIVERY_RECEIPT_SELECT = {
  id: true,
  delivery_note_number: true,
  received_on: true,
  createdAt: true,
} as const satisfies Prisma.PurchaseReceiptSelect;

/** Units of an order line that arrived with one receipt. */
export type ReceivedUnits = {
  quantity: Prisma.Decimal;
  receipt: Prisma.PurchaseReceiptGetPayload<{
    select: typeof DELIVERY_RECEIPT_SELECT;
  }>;
};

type ReceivedItem = {
  id: string;
  quantity_received: Prisma.Decimal;
  receipt_lines: ReceivedUnits[];
};

function oldestFirst(a: ReceivedUnits, b: ReceivedUnits): number {
  return (
    a.receipt.received_on.getTime() - b.receipt.received_on.getTime() ||
    a.receipt.createdAt.getTime() - b.receipt.createdAt.getTime() ||
    a.receipt.id.localeCompare(b.receipt.id)
  );
}

/** AUT-4880: one entry per receipt, oldest delivery first. */
export function receiptDeliveries(received: ReceivedUnits[]) {
  const byReceipt = new Map<string, ReceivedUnits>();
  for (const { receipt, quantity } of received) {
    const sum = byReceipt.get(receipt.id)?.quantity ?? new Decimal(0);
    byReceipt.set(receipt.id, { receipt, quantity: sum.add(quantity) });
  }
  return [...byReceipt.values()]
    .sort(oldestFirst)
    .map(({ receipt, quantity }) => ({
      receivedOn: receipt.received_on.toISOString().slice(0, 10),
      deliveryNoteNumber: receipt.delivery_note_number,
      quantity: quantity.toNumber(),
    }));
}

/** Received units per order line that no receipt line covers: complained ones, or goods without a receipt. */
function unitsWithoutReceiptLine(items: ReceivedItem[]): Map<string, Decimal> {
  const open = new Map<string, Decimal>();
  for (const item of items) {
    const rest = item.receipt_lines.reduce(
      (sum, line) => sum.sub(line.quantity),
      new Decimal(item.quantity_received),
    );
    if (rest.gt(0)) open.set(item.id, rest);
  }
  return open;
}

/**
 * Complained units count as received but get no receipt line, only a return that names the receipt. A cancelled
 * return counts too: its goods stay received. Never more than the order line counts, because a redelivery may
 * have taken the place of units accepted later.
 */
export async function complainedUnits(
  prisma: Prisma.TransactionClient,
  tenantId: string,
  items: ReceivedItem[],
): Promise<Map<string, ReceivedUnits[]>> {
  const units = new Map<string, ReceivedUnits[]>();
  const open = unitsWithoutReceiptLine(items);
  if (open.size === 0) return units;

  const complaints = await prisma.supplierReturnLine.findMany({
    where: {
      tenant_id: tenantId,
      purchase_order_item_id: { in: [...open.keys()] },
      // Surplus never counts as received.
      reason: { not: SupplierReturnReason.SURPLUS },
      return: { purchase_receipt_id: { not: null } },
    },
    select: {
      purchase_order_item_id: true,
      quantity: true,
      uncounted_quantity: true,
      return: { select: { purchase_receipt_id: true } },
    },
    orderBy: [{ return: { createdAt: 'asc' } }, { id: 'asc' }],
  });
  const receipts = await prisma.purchaseReceipt.findMany({
    where: {
      tenant_id: tenantId,
      id: {
        in: complaints.flatMap((line) => line.return.purchase_receipt_id ?? []),
      },
      reversed_at: null,
    },
    select: DELIVERY_RECEIPT_SELECT,
  });
  const receiptById = new Map(receipts.map((row) => [row.id, row]));

  for (const line of complaints) {
    const itemId = line.purchase_order_item_id!;
    const receipt = receiptById.get(line.return.purchase_receipt_id!);
    const rest = open.get(itemId)!;
    const quantity = Decimal.min(
      rest,
      line.quantity.sub(line.uncounted_quantity),
    );
    if (!receipt || quantity.lte(0)) continue;
    open.set(itemId, rest.sub(quantity));
    units.set(itemId, [...(units.get(itemId) ?? []), { receipt, quantity }]);
  }
  return units;
}

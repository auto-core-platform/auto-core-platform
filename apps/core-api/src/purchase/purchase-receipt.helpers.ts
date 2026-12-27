import {
  bindStatusUpdateMany,
  guardedStatusUpdate,
} from '../common/utils/status-transition.js';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { assertStockQuantityValid } from '../inventory/stock-quantity-unit.js';
import {
  PartsReservationStatus,
  Prisma,
  PurchaseOrderStatus,
} from '@prisma/client';

import Decimal = Prisma.Decimal;

export interface IncomingReceiptItem {
  itemId: string;
  quantity: number;
  locationId?: string;
  overDelivery?: 'ACCEPT' | 'REJECT';
  /** AUT-4595: cost from the delivery note, stored on an order line that has none before it is booked. */
  unitCostIfMissing?: number;
  /** AUT-3291: price of this delivery; also prices an order line that has none. */
  unitCost?: number;
}

export interface PoItemSummary {
  id: string;
  catalog_item_id: string;
  quantity: number | Decimal;
  quantity_received: number | Decimal;
  unit_cost: number | Decimal | null;
  catalog_item?: { sku: string; unit?: string | null } | null;
}

export interface ValidatedAggregatedReceiptItem {
  quantity: Decimal;
  received: IncomingReceiptItem;
  poItem: PoItemSummary;
  quantityReceived: Decimal;
  /** Units beyond the open rest, with the decision taken for them (zero when within the rest). */
  excess: Decimal;
  overDelivery?: 'ACCEPT' | 'REJECT';
}

export interface ReceivedReservationState {
  status: PartsReservationStatus;
  detached_at: Date | null;
}

/** Resolves a quantity above the open rest by the given decision, or refuses it without one. */
function applyOverDelivery(
  aggregate: ValidatedAggregatedReceiptItem,
  currentItem: PoItemSummary,
): void {
  const { quantity, overDelivery } = aggregate;
  const rest = new Decimal(currentItem.quantity).sub(
    currentItem.quantity_received,
  );
  if (quantity.lte(rest)) {
    return;
  }
  // A full line takes a surplus delivery only by ACCEPT: there is no open rest a REJECT could book.
  if (!overDelivery || (rest.lte(0) && overDelivery === 'REJECT')) {
    const sku = currentItem.catalog_item?.sku ?? currentItem.catalog_item_id;
    throw new BadRequestException({
      code: 'PURCHASE_RECEIPT_EXCEEDS_REMAINING',
      message: `Cannot receive more than ordered for ${sku}: ${rest.toString()} open`,
      sku,
      remaining: rest.toString(),
    });
  }
  aggregate.excess = quantity.sub(rest);
  if (overDelivery === 'REJECT') {
    aggregate.quantity = rest;
  }
}

/**
 * Aggregates incoming received items by purchase order item and validates:
 * - itemId exists
 * - itemId belongs to the purchase order
 * - Item exists in current database snapshot
 * - Aggregated received quantity does not exceed ordered quantity, unless an over-delivery decision was given
 *   (ACCEPT books everything, also on a full line; REJECT books only the open rest)
 */
export function aggregateAndValidateReceiptItems(
  receivedItems: IncomingReceiptItem[],
  poItems: PoItemSummary[],
  currentItemsMap: Map<string, PoItemSummary>,
): ValidatedAggregatedReceiptItem[] {
  const aggregatedReceived = new Map<string, ValidatedAggregatedReceiptItem>();
  const poItemsMap = new Map(poItems.map((i) => [i.id, i]));

  for (const received of receivedItems) {
    if (!received.itemId) {
      throw new BadRequestException(
        'itemId is required for each received item',
      );
    }

    const poItem = poItemsMap.get(received.itemId);
    if (!poItem) {
      throw new NotFoundException({
        code: 'PURCHASE_ORDER_ITEM_NOT_FOUND',
        message: 'Purchase order item not found.',
      });
    }

    const existing = aggregatedReceived.get(poItem.id);
    if (existing) {
      existing.quantity = existing.quantity.add(new Decimal(received.quantity));
    } else {
      const currentItem = currentItemsMap.get(poItem.id);
      aggregatedReceived.set(poItem.id, {
        quantity: new Decimal(received.quantity),
        received,
        poItem,
        quantityReceived: new Decimal(currentItem?.quantity_received ?? 0),
        excess: new Decimal(0),
        overDelivery: received.overDelivery,
      });
    }
  }

  const validatedAggregatedItems = Array.from(aggregatedReceived.values());

  for (const aggregate of validatedAggregatedItems) {
    const { poItem, received } = aggregate;
    const currentItem = currentItemsMap.get(poItem.id);
    if (!currentItem) {
      throw new BadRequestException(`Item ${received.itemId} not found in DB`);
    }

    assertStockQuantityValid({
      unit: poItem.catalog_item?.unit,
      quantity: aggregate.quantity,
    });
    applyOverDelivery(aggregate, currentItem);
  }

  return validatedAggregatedItems;
}

/**
 * Determines new purchase order status after receiving items or reversing a scanner receipt: all received is
 * COMPLETED, some PARTIAL, none SENT again (a reversal can take a PARTIAL or COMPLETED order back to that).
 */
export function determinePostReceiptStatus(
  items: Array<{
    quantity: number | Decimal;
    quantity_received: number | Decimal;
  }>,
  currentStatus: PurchaseOrderStatus,
): PurchaseOrderStatus {
  if (items.length === 0) {
    return currentStatus;
  }

  const allReceived = items.every((i) =>
    new Decimal(i.quantity_received).gte(new Decimal(i.quantity)),
  );
  const anyReceived = items.some((i) => new Decimal(i.quantity_received).gt(0));

  if (allReceived) {
    return PurchaseOrderStatus.COMPLETED;
  }
  if (anyReceived) {
    return PurchaseOrderStatus.PARTIAL;
  }

  // A scanner reversal can take everything back: nothing received means SENT again. A DRAFT stays a draft.
  if (
    currentStatus === PurchaseOrderStatus.PARTIAL ||
    currentStatus === PurchaseOrderStatus.COMPLETED
  ) {
    return PurchaseOrderStatus.SENT;
  }

  return currentStatus;
}

/**
 * An allocated slice still owns the received units: it is neither released nor
 * cancelled, so receipt transfers the goods into the job tote.
 */
export function isAllocatedReservation<T extends ReceivedReservationState>(
  reservation: T | null | undefined,
): reservation is T {
  return Boolean(
    reservation &&
    reservation.status !== PartsReservationStatus.CANCELLED &&
    reservation.detached_at === null,
  );
}

/**
 * How a receipt of a line divides between its job and free stock: the job gets at most what it still waits for,
 * the rest of a raised line (AUT-3293) and an accepted excess (AUT-3292) are free stock. Without a live
 * reservation everything is free stock.
 */
export function splitReservedReceipt(
  item: Pick<
    ValidatedAggregatedReceiptItem,
    'quantity' | 'excess' | 'overDelivery'
  >,
  reservation:
    | (ReceivedReservationState & {
        quantity: Decimal | number;
        quantity_received: Decimal | number;
      })
    | null
    | undefined,
): { reserved: Decimal; free: Decimal } {
  if (!isAllocatedReservation(reservation)) {
    return { reserved: new Decimal(0), free: item.quantity };
  }
  const surplus = item.overDelivery === 'ACCEPT' ? item.excess : new Decimal(0);
  const outstanding = new Decimal(reservation.quantity).sub(
    reservation.quantity_received,
  );
  const reserved = Decimal.max(
    Decimal.min(item.quantity.sub(surplus), outstanding),
    0,
  );
  return { reserved, free: item.quantity.sub(reserved) };
}

/**
 * A slice becomes STAGED once its cumulative receipt covers the reserved
 * quantity; a partial receipt stays ORDERED.
 */
export function determineReceivedReservationStatus(
  quantity: number | Decimal,
  quantityReceived: number | Decimal,
): PartsReservationStatus {
  return new Decimal(quantityReceived).gte(new Decimal(quantity))
    ? PartsReservationStatus.STAGED
    : PartsReservationStatus.ORDERED;
}

/**
 * The one write of the order header in a receipt or its reversal: `updatedAt` always rises, so one realtime
 * event goes out per booking (AUT-2508), and the status follows. A second write in the same transaction would
 * re-check the header's site key, which deadlocks against a holder of the site that waits for the booked stock.
 */
export async function writeReceiptHeader(
  tx: Prisma.TransactionClient,
  header: {
    tenantId: string;
    orderId: string;
    from: PurchaseOrderStatus;
    to: PurchaseOrderStatus;
  },
): Promise<void> {
  if (header.from === header.to) {
    // The write result names the site, so the event goes to the site room.
    await tx.purchaseOrder.update({
      where: { id: header.orderId },
      data: { updatedAt: new Date() },
      select: { id: true, site_id: true },
    });
    return;
  }
  await guardedStatusUpdate(bindStatusUpdateMany(tx.purchaseOrder), {
    id: header.orderId,
    tenantId: header.tenantId,
    from: header.from,
    to: header.to,
    extraData: { updatedAt: new Date() },
    conflictMessage:
      'Purchase order status changed concurrently. Please refresh and try again.',
  });
}

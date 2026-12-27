import {
  PartsReservationKind,
  PartsReservationStatus,
  Prisma,
} from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { CountAccess } from './inventory-count-transitions.js';

import Decimal = Prisma.Decimal;

export type BlockingOrderKind = 'WORKSHOP' | 'SALES' | 'TRANSFER';

/** An order or stock transfer that holds stock of an item/bin, so posting a shortage there is refused. */
export interface BlockingOrder {
  kind: BlockingOrderKind;
  orderId: string;
  orderNumber: string;
  quantity: Decimal;
}

interface BlockedKey {
  itemId: string;
  locationId: string;
}

type OrderRef = { id: string; order_number: string };

const key = (itemId: string, locationId: string) => `${itemId}|${locationId}`;

/** Sums the holds per item/bin and order. */
class BlockingOrders {
  private readonly byKey = new Map<string, Map<string, BlockingOrder>>();

  add(
    lineKey: string,
    kind: BlockingOrderKind,
    order: OrderRef,
    quantity: Decimal,
  ): void {
    if (quantity.lte(0)) return;
    const orders = this.byKey.get(lineKey) ?? new Map<string, BlockingOrder>();
    const previous = orders.get(order.id)?.quantity ?? new Decimal(0);
    orders.set(order.id, {
      kind,
      orderId: order.id,
      orderNumber: order.order_number,
      quantity: previous.add(quantity),
    });
    this.byKey.set(lineKey, orders);
  }

  get(lineKey: string): BlockingOrder[] {
    return [...(this.byKey.get(lineKey)?.values() ?? [])].sort((a, b) =>
      a.orderNumber.localeCompare(b.orderNumber),
    );
  }
}

const orderSelect = { select: { id: true, order_number: true } } as const;

/** Workshop reservations on the bin, and parts staged for an order in a tote bin. */
async function addWorkshopHolds(
  db: PrismaService,
  { tenantId, siteId }: CountAccess,
  itemIds: string[],
  locationIds: string[],
  holds: BlockingOrders,
): Promise<void> {
  const reservations = await db.partsReservation.findMany({
    where: {
      tenant_id: tenantId,
      OR: [
        {
          kind: PartsReservationKind.ON_HAND,
          status: PartsReservationStatus.OPEN,
          location_id: { in: locationIds },
        },
        {
          detached_at: null,
          status: { not: PartsReservationStatus.CANCELLED },
          quantity_staged: { gt: new Decimal(0) },
        },
      ],
      workshop_task_line_item: {
        catalog_item_id: { in: itemIds },
        workshop_task: {
          workshop_order: { tenant_id: tenantId, site_id: siteId },
        },
      },
    },
    select: {
      kind: true,
      status: true,
      location_id: true,
      quantity: true,
      quantity_received: true,
      quantity_staged: true,
      detached_at: true,
      workshop_task_line_item: {
        select: {
          catalog_item_id: true,
          workshop_task: {
            select: {
              workshop_order: {
                select: {
                  id: true,
                  order_number: true,
                  staging_location_id: true,
                },
              },
            },
          },
        },
      },
    },
  });
  for (const res of reservations) {
    const itemId = res.workshop_task_line_item.catalog_item_id as string;
    const order = res.workshop_task_line_item.workshop_task.workshop_order;
    if (
      res.kind === PartsReservationKind.ON_HAND &&
      res.status === PartsReservationStatus.OPEN &&
      res.location_id
    ) {
      holds.add(
        key(itemId, res.location_id),
        'WORKSHOP',
        order,
        res.quantity.sub(res.quantity_received),
      );
    }
    if (!res.detached_at && order.staging_location_id) {
      holds.add(
        key(itemId, order.staging_location_id),
        'WORKSHOP',
        order,
        res.quantity_staged,
      );
    }
  }
}

/** Open sales picks hold stock on the pick bin (ADR-0044 section 10). */
async function addSalesHolds(
  db: PrismaService,
  { tenantId, siteId }: CountAccess,
  itemIds: string[],
  locationIds: string[],
  holds: BlockingOrders,
): Promise<void> {
  const picks = await db.salesOrderItemPick.findMany({
    where: {
      tenant_id: tenantId,
      site_id: siteId,
      catalog_item_id: { in: itemIds },
      pick_location_id: { in: locationIds },
    },
    select: {
      catalog_item_id: true,
      pick_location_id: true,
      quantity: true,
      released_quantity: true,
      consumed_quantity: true,
      sales_order_item: { select: { sales_order: orderSelect } },
    },
  });
  for (const pick of picks) {
    holds.add(
      key(pick.catalog_item_id, pick.pick_location_id),
      'SALES',
      pick.sales_order_item.sales_order,
      pick.quantity.sub(pick.released_quantity).sub(pick.consumed_quantity),
    );
  }
}

/** Confirmed sales orders hold stock on its bin (AUT-3363). */
async function addSalesReservationHolds(
  db: PrismaService,
  { tenantId, siteId }: CountAccess,
  itemIds: string[],
  locationIds: string[],
  holds: BlockingOrders,
): Promise<void> {
  const reservations = await db.salesOrderItemReservation.findMany({
    where: {
      tenant_id: tenantId,
      site_id: siteId,
      catalog_item_id: { in: itemIds },
      location_id: { in: locationIds },
    },
    select: {
      catalog_item_id: true,
      location_id: true,
      quantity: true,
      sales_order_item: { select: { sales_order: orderSelect } },
    },
  });
  for (const row of reservations) {
    holds.add(
      key(row.catalog_item_id, row.location_id),
      'SALES',
      row.sales_order_item.sales_order,
      row.quantity,
    );
  }
}

/** Approved stock transfers hold their source bins until ship, cancel or expiry (AUT-3548). */
async function addTransferHolds(
  db: PrismaService,
  { tenantId, siteId }: CountAccess,
  itemIds: string[],
  locationIds: string[],
  holds: BlockingOrders,
): Promise<void> {
  const reservations = await db.stockTransferReservation.findMany({
    where: {
      tenant_id: tenantId,
      site_id: siteId,
      catalog_item_id: { in: itemIds },
      location_id: { in: locationIds },
      released_at: null,
    },
    select: {
      catalog_item_id: true,
      location_id: true,
      quantity: true,
      transfer: { select: { id: true, transfer_number: true } },
    },
  });
  for (const { transfer, ...row } of reservations) {
    holds.add(
      key(row.catalog_item_id, row.location_id),
      'TRANSFER',
      { id: transfer.id, order_number: transfer.transfer_number },
      row.quantity,
    );
  }
}

/**
 * The orders and transfers holding stock of the blocked item/bin pairs, per `itemId|locationId`;
 * only orders of the caller's tenant and site.
 */
export async function loadBlockingOrders(
  db: PrismaService,
  access: CountAccess,
  blocked: readonly BlockedKey[],
): Promise<(line: BlockedKey) => BlockingOrder[]> {
  const holds = new BlockingOrders();
  if (blocked.length > 0) {
    const itemIds = [...new Set(blocked.map((line) => line.itemId))];
    const locationIds = [...new Set(blocked.map((line) => line.locationId))];
    await addWorkshopHolds(db, access, itemIds, locationIds, holds);
    await addSalesHolds(db, access, itemIds, locationIds, holds);
    await addSalesReservationHolds(db, access, itemIds, locationIds, holds);
    await addTransferHolds(db, access, itemIds, locationIds, holds);
  }
  return (line) => holds.get(key(line.itemId, line.locationId));
}

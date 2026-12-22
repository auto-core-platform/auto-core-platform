import { LocationType, PartsReservationStatus, Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import { TOTE_OCCUPYING_ORDER_STATUSES } from '../workshop/workshop-staging-tote.helpers.js';
import type { CountAccess } from './inventory-count-transitions.js';

import Decimal = Prisma.Decimal;

type Db = PrismaService | Prisma.TransactionClient;

export interface LineStagingContext {
  stagingOrderId: string | null;
  stagingOrderNumber: string | null;
  hasStagedParts: boolean;
}

export const stagingLineKey = (itemId: string, locationId: string): string =>
  `${itemId}|${locationId}`;

/**
 * Total quantity currently staged for workshop orders per `itemId|locationId`.
 * Always scoped to `tenant_id` and `site_id` inside the caller's transaction/client.
 */
export async function loadStagedQuantitiesByLineKey(
  db: Db,
  tenantId: string,
  siteId: string,
  itemIds: readonly string[],
  locationIds: readonly string[],
): Promise<Map<string, Decimal>> {
  const result = new Map<string, Decimal>();
  if (itemIds.length === 0 || locationIds.length === 0) {
    return result;
  }
  const reservations = await db.partsReservation.findMany({
    where: {
      tenant_id: tenantId,
      detached_at: null,
      status: { not: PartsReservationStatus.CANCELLED },
      quantity_staged: { gt: new Decimal(0) },
      workshop_task_line_item: {
        catalog_item_id: { in: [...new Set(itemIds)] },
        workshop_task: {
          workshop_order: {
            tenant_id: tenantId,
            site_id: siteId,
            staging_location_id: { in: [...new Set(locationIds)] },
          },
        },
      },
    },
    select: {
      quantity_staged: true,
      workshop_task_line_item: {
        select: {
          catalog_item_id: true,
          workshop_task: {
            select: {
              workshop_order: {
                select: { staging_location_id: true },
              },
            },
          },
        },
      },
    },
  });
  for (const res of reservations) {
    const itemId = res.workshop_task_line_item.catalog_item_id;
    const locId =
      res.workshop_task_line_item.workshop_task.workshop_order
        .staging_location_id;
    if (!itemId || !locId) continue;
    const key = stagingLineKey(itemId, locId);
    result.set(
      key,
      (result.get(key) ?? new Decimal(0)).add(res.quantity_staged),
    );
  }
  return result;
}

/**
 * Loads workshop order links and staged status for count lines sitting in `staging_tote` bins.
 * Lines in other bin types are skipped without extra queries.
 */
export async function loadStagingContextForLines(
  db: Db,
  access: CountAccess,
  lines: readonly {
    catalog_item_id: string;
    location_id: string;
    location: { type: LocationType };
  }[],
): Promise<Map<string, LineStagingContext>> {
  const toteLines = lines.filter(
    (line) => line.location.type === LocationType.staging_tote,
  );
  const result = new Map<string, LineStagingContext>();
  if (toteLines.length === 0) {
    return result;
  }
  const toteIds = [...new Set(toteLines.map((line) => line.location_id))];
  const itemIds = [...new Set(toteLines.map((line) => line.catalog_item_id))];

  const [stagedReservations, occupyingOrders] = await Promise.all([
    db.partsReservation.findMany({
      where: {
        tenant_id: access.tenantId,
        detached_at: null,
        status: { not: PartsReservationStatus.CANCELLED },
        quantity_staged: { gt: new Decimal(0) },
        workshop_task_line_item: {
          catalog_item_id: { in: itemIds },
          workshop_task: {
            workshop_order: {
              tenant_id: access.tenantId,
              site_id: access.siteId,
              staging_location_id: { in: toteIds },
            },
          },
        },
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: {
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
    }),
    db.workshopOrder.findMany({
      where: {
        tenant_id: access.tenantId,
        site_id: access.siteId,
        staging_location_id: { in: toteIds },
        status: { in: TOTE_OCCUPYING_ORDER_STATUSES },
      },
      orderBy: { order_number: 'asc' },
      select: { id: true, order_number: true, staging_location_id: true },
    }),
  ]);

  const orderByTote = new Map<string, { id: string; orderNumber: string }>();
  for (const order of occupyingOrders) {
    if (
      order.staging_location_id &&
      !orderByTote.has(order.staging_location_id)
    ) {
      orderByTote.set(order.staging_location_id, {
        id: order.id,
        orderNumber: order.order_number,
      });
    }
  }

  const stagedOrderByKey = new Map<
    string,
    { id: string; orderNumber: string }
  >();
  for (const res of stagedReservations) {
    const itemId = res.workshop_task_line_item.catalog_item_id;
    const order = res.workshop_task_line_item.workshop_task.workshop_order;
    if (!itemId || !order.staging_location_id) continue;
    const key = stagingLineKey(itemId, order.staging_location_id);
    if (!stagedOrderByKey.has(key)) {
      stagedOrderByKey.set(key, {
        id: order.id,
        orderNumber: order.order_number,
      });
    }
  }

  for (const line of toteLines) {
    const key = stagingLineKey(line.catalog_item_id, line.location_id);
    const stagedOrder = stagedOrderByKey.get(key);
    const occupyingOrder = orderByTote.get(line.location_id);
    const order = stagedOrder ?? occupyingOrder ?? null;
    result.set(key, {
      stagingOrderId: order?.id ?? null,
      stagingOrderNumber: order?.orderNumber ?? null,
      hasStagedParts: stagedOrder !== undefined,
    });
  }
  return result;
}

/**
 * Uncounted lines in staging totes with staged parts are never set to 0 by "Count as 0":
 * returns the ids of uncounted lines that may receive an assumed-zero entry.
 */
export async function filterZeroableUncountedLineIds(
  tx: Prisma.TransactionClient,
  access: CountAccess,
  uncounted: readonly {
    id: string;
    catalog_item_id: string;
    location_id: string;
    location: { type: LocationType };
  }[],
): Promise<string[]> {
  const toteLines = uncounted.filter(
    (line) => line.location.type === LocationType.staging_tote,
  );
  if (toteLines.length === 0) {
    return uncounted.map((line) => line.id);
  }
  const staged = await loadStagedQuantitiesByLineKey(
    tx,
    access.tenantId,
    access.siteId,
    toteLines.map((line) => line.catalog_item_id),
    toteLines.map((line) => line.location_id),
  );
  return uncounted
    .filter((line) => {
      if (line.location.type !== LocationType.staging_tote) {
        return true;
      }
      const qty = staged.get(
        stagingLineKey(line.catalog_item_id, line.location_id),
      );
      return !qty || qty.lte(0);
    })
    .map((line) => line.id);
}

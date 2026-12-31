import type { PrismaService } from '../prisma/prisma.service.js';
import { resolveActorLabel } from '../common/utils/actor-label.js';

/** A box that stands longer than this is marked as not collected (AUT-4092). */
const STAGED_OVERDUE_MS = 2 * 24 * 60 * 60 * 1000;

export interface StagedBox {
  orderId: string;
  orderNumber: string;
  toteCode: string;
  toteName: string;
  mechanicName: string | null;
  /** Last booking into the box; null when the ledger has none. */
  stagedAt: Date | null;
  stagedByName: string | null;
  overdue: boolean;
}

type StagedOrder = {
  id: string;
  order_number: string;
  stagingLocation: { code: string; name: string } | null;
  mechanic: { name: string } | null;
};

type LastBooking = {
  createdAt: Date;
  created_by: Parameters<typeof resolveActorLabel>[0];
};

function toStagedBox(
  order: StagedOrder,
  last: LastBooking | undefined,
  tenantId: string,
  now: Date,
): StagedBox {
  const stagedAt = last ? last.createdAt : null;
  return {
    orderId: order.id,
    orderNumber: order.order_number,
    toteCode: order.stagingLocation?.code ?? '',
    toteName: order.stagingLocation?.name ?? '',
    mechanicName: order.mechanic?.name ?? null,
    stagedAt,
    stagedByName: resolveActorLabel(last?.created_by, tenantId),
    overdue: isOverdue(stagedAt, now),
  };
}

function isOverdue(stagedAt: Date | null, now: Date): boolean {
  if (!stagedAt) return false;
  return now.getTime() - stagedAt.getTime() > STAGED_OVERDUE_MS;
}

function byStandingTime(a: StagedBox, b: StagedBox): number {
  return (
    (a.stagedAt?.getTime() ?? 0) - (b.stagedAt?.getTime() ?? 0) ||
    a.orderNumber.localeCompare(b.orderNumber)
  );
}

/**
 * "Bereitgelegt" (AUT-4092): every order of the site whose tote still holds parts, longest standing first.
 * Once all parts are taken out, `quantity_staged` is zero and the order drops off.
 */
export async function loadStagedBoxes(
  db: PrismaService,
  tenantId: string,
  siteId: string,
  now: Date = new Date(),
): Promise<StagedBox[]> {
  const holdsParts = { tenant_id: tenantId, quantity_staged: { gt: 0 } };
  const orders = await db.workshopOrder.findMany({
    where: {
      tenant_id: tenantId,
      site_id: siteId,
      staging_location_id: { not: null },
      tasks: {
        some: {
          tenant_id: tenantId,
          line_items: {
            some: {
              tenant_id: tenantId,
              parts_reservations: { some: holdsParts },
            },
          },
        },
      },
    },
    select: {
      id: true,
      order_number: true,
      staging_location_id: true,
      stagingLocation: { select: { code: true, name: true } },
      mechanic: { select: { name: true } },
    },
  });
  if (orders.length === 0) return [];

  const bookings = await db.inventoryTransaction.findMany({
    where: {
      tenant_id: tenantId,
      site_id: siteId,
      location_id: {
        in: orders.flatMap((order) => order.staging_location_id ?? []),
      },
      quantity: { gt: 0 },
      parts_reservation: {
        ...holdsParts,
        workshop_task_line_item: {
          workshop_task: {
            workshop_order_id: { in: orders.map((order) => order.id) },
          },
        },
      },
    },
    orderBy: { seq: 'desc' },
    select: {
      createdAt: true,
      created_by: {
        select: {
          firstName: true,
          lastName: true,
          employees: {
            where: { tenant_id: tenantId },
            select: { tenant_id: true, name: true },
          },
        },
      },
      parts_reservation: {
        select: {
          workshop_task_line_item: {
            select: {
              workshop_task: { select: { workshop_order_id: true } },
            },
          },
        },
      },
    },
  });
  // Newest first: the first booking seen per order is the last one into its box.
  const lastByOrder = new Map<string, (typeof bookings)[number]>();
  for (const booking of bookings) {
    const orderId =
      booking.parts_reservation?.workshop_task_line_item.workshop_task
        .workshop_order_id;
    if (orderId && !lastByOrder.has(orderId)) lastByOrder.set(orderId, booking);
  }

  return orders
    .map((order) =>
      toStagedBox(order, lastByOrder.get(order.id), tenantId, now),
    )
    .sort(byStandingTime);
}

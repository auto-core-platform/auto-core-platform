import type { Prisma, WorkshopOrderStatus } from '@prisma/client';
import { halfOpenOverlaps } from './workshop-planner.slots.js';

type ScheduledRow = {
  id: string;
  mechanic_id: string | null;
  scheduled_start_at: Date | null;
  scheduled_end_at: Date | null;
};

type Slot = { id: string; mechanicId: string; start: Date; end: Date };

export type MechanicOverlap = {
  orderNumber: string;
  startAt: Date;
  endAt: Date;
};

type Scope = {
  db: Pick<Prisma.TransactionClient, 'workshopOrder'>;
  tenantId: string;
  siteId: string;
  statuses: WorkshopOrderStatus[];
};

function slotOf(row: ScheduledRow): Slot | null {
  const { id, mechanic_id, scheduled_start_at, scheduled_end_at } = row;
  return mechanic_id && scheduled_start_at && scheduled_end_at
    ? {
        id,
        mechanicId: mechanic_id,
        start: scheduled_start_at,
        end: scheduled_end_at,
      }
    : null;
}

/** Active appointments of these mechanics at the site that touch [from, to). */
function findMechanicAppointments(
  scope: Scope,
  mechanicIds: string[],
  from: Date,
  to: Date,
) {
  return scope.db.workshopOrder.findMany({
    where: {
      tenant_id: scope.tenantId,
      site_id: scope.siteId,
      status: { in: scope.statuses },
      mechanic_id: { in: mechanicIds },
      scheduled_start_at: { lt: to },
      scheduled_end_at: { gt: from },
    },
    select: {
      id: true,
      order_number: true,
      mechanic_id: true,
      scheduled_start_at: true,
      scheduled_end_at: true,
    },
    orderBy: { scheduled_start_at: 'asc' },
  });
}

/**
 * Ids of the given orders whose mechanic has another appointment at the same time (AUT-3754), also one that
 * the board day does not show. Appointments that only touch do not overlap.
 */
export async function findDoubleBookedOrderIds(
  scope: Scope,
  orders: ReadonlyArray<ScheduledRow & { status: WorkshopOrderStatus }>,
): Promise<Set<string>> {
  const slots = orders
    .filter((order) => scope.statuses.includes(order.status))
    .flatMap((order) => slotOf(order) ?? []);
  if (slots.length === 0) return new Set();
  const others = await findMechanicAppointments(
    scope,
    [...new Set(slots.map((slot) => slot.mechanicId))],
    new Date(Math.min(...slots.map((slot) => slot.start.getTime()))),
    new Date(Math.max(...slots.map((slot) => slot.end.getTime()))),
  );
  const otherSlots = others.flatMap((row) => slotOf(row) ?? []);
  return new Set(
    slots
      .filter((slot) =>
        otherSlots.some(
          (other) =>
            other.id !== slot.id &&
            other.mechanicId === slot.mechanicId &&
            halfOpenOverlaps(slot, other),
        ),
      )
      .map((slot) => slot.id),
  );
}

/** The mechanic's other appointments that overlap this order's one; the assignment stays allowed (AUT-3754). */
export async function findMechanicOverlaps(
  scope: Scope,
  order: ScheduledRow,
): Promise<MechanicOverlap[]> {
  const slot = slotOf(order);
  if (!slot) return [];
  const others = await findMechanicAppointments(
    scope,
    [slot.mechanicId],
    slot.start,
    slot.end,
  );
  return others.flatMap((other) =>
    other.id !== slot.id && other.scheduled_start_at && other.scheduled_end_at
      ? [
          {
            orderNumber: other.order_number,
            startAt: other.scheduled_start_at,
            endAt: other.scheduled_end_at,
          },
        ]
      : [],
  );
}

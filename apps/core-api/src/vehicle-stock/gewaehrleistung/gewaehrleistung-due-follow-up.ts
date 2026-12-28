import type { Prisma, WorkshopOrderStatus } from '@prisma/client';
import { toFollowUpEntryResponse } from '../../follow-up/follow-up.mapper.js';
import {
  findAttendedSaleIds,
  gewaehrleistungStand,
  isUpcomingAppointment,
} from './gewaehrleistung-due-stand.js';

/** Orders that mean "the vehicle is already in the workshop's hands": booked, checked in or running. */
const OPEN_WORK_ORDER_STATUSES: WorkshopOrderStatus[] = [
  'SCHEDULED',
  'INTAKE',
  'IN_PROGRESS',
];

type FollowUpReadClient = {
  followUpEntry: Pick<Prisma.TransactionClient['followUpEntry'], 'findMany'>;
  workshopOrder: Pick<Prisma.TransactionClient['workshopOrder'], 'findMany'>;
};

/**
 * Adds to each row of the Gewährleistung-due list the current follow-up entry of the sale, the appointment (or open
 * workshop order) of its vehicle and the stand that follows from both. Batched reads per page, scoped by `tenant_id`.
 */
export async function attachFollowUpState<
  TRow extends { id: string; vehicle_id: string },
>(
  db: FollowUpReadClient,
  scope: { tenantId: string; siteIds: readonly string[] },
  rows: TRow[],
) {
  if (rows.length === 0) {
    return rows.map((row) => ({
      ...row,
      follow_up: null,
      work_order: null,
      stand: gewaehrleistungStand(undefined, false),
    }));
  }
  const now = new Date();
  const [attendedSaleIds, entries, orders] = await Promise.all([
    findAttendedSaleIds(
      db,
      scope,
      rows.map((row) => row.id),
    ),
    db.followUpEntry.findMany({
      where: {
        tenant_id: scope.tenantId,
        is_current: true,
        vehicle_sale_id: { in: rows.map((row) => row.id) },
      },
      select: {
        id: true,
        vehicle_sale_id: true,
        outcome: true,
        status: true,
        note: true,
        follow_up_on: true,
        created_at: true,
        is_current: true,
        actor_member: {
          select: {
            user: {
              select: { firstName: true, lastName: true, email: true },
            },
          },
        },
      },
    }),
    db.workshopOrder.findMany({
      where: {
        tenant_id: scope.tenantId,
        site_id: { in: [...scope.siteIds] },
        vehicle_id: { in: rows.map((row) => row.vehicle_id) },
        status: { in: OPEN_WORK_ORDER_STATUSES },
      },
      select: {
        id: true,
        vehicle_id: true,
        order_number: true,
        status: true,
        scheduled_start_at: true,
      },
      orderBy: [
        { scheduled_start_at: { sort: 'asc', nulls: 'last' } },
        { id: 'asc' },
      ],
    }),
  ]);
  const entryBySale = new Map(entries.map((e) => [e.vehicle_sale_id, e]));
  // The upcoming appointment, which sets the stand, wins over an older open order of the vehicle.
  const upcoming = orders.filter((order) => isUpcomingAppointment(order, now));
  const orderByVehicle = new Map<string, (typeof orders)[number]>();
  for (const order of [...upcoming, ...orders]) {
    if (!orderByVehicle.has(order.vehicle_id)) {
      orderByVehicle.set(order.vehicle_id, order);
    }
  }
  const bookedVehicles = new Set(upcoming.map((order) => order.vehicle_id));
  const attended = new Set(attendedSaleIds);
  return rows.map((row) => {
    const entry = entryBySale.get(row.id);
    const order = orderByVehicle.get(row.vehicle_id);
    return {
      ...row,
      stand: gewaehrleistungStand(
        entry?.outcome,
        bookedVehicles.has(row.vehicle_id) || attended.has(row.id),
        Boolean(entry?.follow_up_on),
      ),
      follow_up: entry ? toFollowUpEntryResponse(entry) : null,
      work_order: order
        ? {
            id: order.id,
            order_number: order.order_number,
            status: order.status as 'SCHEDULED' | 'INTAKE' | 'IN_PROGRESS',
            scheduled_start_at: order.scheduled_start_at?.toISOString() ?? null,
          }
        : null,
    };
  });
}

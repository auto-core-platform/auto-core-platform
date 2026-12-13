import type { Prisma, WorkshopOrderStatus } from '@prisma/client';
import { toFollowUpEntryResponse } from '../../follow-up/follow-up.mapper.js';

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
 * Adds the current follow-up entry of each sale and the next open workshop order of its vehicle to the rows of the
 * Gewährleistung-due list. Two batched reads per page, both scoped by `tenant_id`.
 */
export async function attachFollowUpState<
  TRow extends { id: string; vehicle_id: string },
>(
  db: FollowUpReadClient,
  scope: { tenantId: string; siteIds: readonly string[] },
  rows: TRow[],
) {
  if (rows.length === 0) {
    return rows.map((row) => ({ ...row, follow_up: null, work_order: null }));
  }
  const [entries, orders] = await Promise.all([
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
  const orderByVehicle = new Map<string, (typeof orders)[number]>();
  for (const order of orders) {
    if (!orderByVehicle.has(order.vehicle_id)) {
      orderByVehicle.set(order.vehicle_id, order);
    }
  }
  return rows.map((row) => {
    const entry = entryBySale.get(row.id);
    const order = orderByVehicle.get(row.vehicle_id);
    return {
      ...row,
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

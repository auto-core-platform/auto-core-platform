import type { Prisma } from '@prisma/client';
import type { PurchaseOrderJobReservationDto } from './dto/purchase-order-response.dto.js';

/** Selection that resolves the workshop job a PO item is reserved for. */
export const JOB_RESERVATION_SELECT = {
  status: true,
  quantity: true,
  quantity_received: true,
  workshop_task_line_item: {
    select: {
      workshop_task: {
        select: {
          workshop_order: {
            select: {
              id: true,
              order_number: true,
              scheduled_start_at: true,
              staging_location_id: true,
              stagingLocation: { select: { id: true, code: true, name: true } },
              vehicle: { select: { plate: true } },
            },
          },
        },
      },
    },
  },
} satisfies Prisma.PartsReservationSelect;

type JobReservationRow = Prisma.PartsReservationGetPayload<{
  select: typeof JOB_RESERVATION_SELECT;
}>;

export function toJobReservation(
  reservation: JobReservationRow | null | undefined,
): PurchaseOrderJobReservationDto | null {
  if (!reservation) {
    return null;
  }
  const order =
    reservation.workshop_task_line_item.workshop_task.workshop_order;
  return {
    status: reservation.status,
    outstandingQuantity: Math.max(
      reservation.quantity.sub(reservation.quantity_received).toNumber(),
      0,
    ),
    workshopOrderId: order.id,
    workshopOrderNumber: order.order_number,
    plate: order.vehicle.plate ?? null,
    scheduledStartAt: order.scheduled_start_at,
    toteId: order.stagingLocation?.id ?? null,
    toteCode: order.stagingLocation?.code ?? null,
  };
}

export function withJobReservations<
  T extends { items: Array<{ parts_reservation?: JobReservationRow | null }> },
>(order: T) {
  return {
    ...order,
    items: (order.items ?? []).map(({ parts_reservation, ...item }) => ({
      ...item,
      job_reservation: toJobReservation(parts_reservation),
    })),
  };
}

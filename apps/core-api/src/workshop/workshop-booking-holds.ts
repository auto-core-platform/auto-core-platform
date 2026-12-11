import { WorkshopBookingRequestStatus, type Prisma } from '@prisma/client';

/** AUT-1895: staff scheduling onto a bay that a verified online request holds. */
export const WORKSHOP_BAY_HELD_BY_ONLINE_REQUEST_CODE =
  'WORKSHOP_BAY_HELD_BY_ONLINE_REQUEST';

/** AUT-1895: same conflict for callers without online_booking.request.read: no requester name, no request id. */
export const WORKSHOP_BAY_HELD_NO_DETAILS_CODE =
  'WORKSHOP_BAY_HELD_BY_ONLINE_REQUEST_NO_DETAILS';

export type BookingHoldWindow = {
  id: string;
  bayId: string;
  start: Date;
  end: Date;
  customerName: string;
};

/**
 * Verified online booking holds that occupy a bay (ADR-0041 §6.1). A hold past `hold_expires_at` is free whether
 * or not the expiry job has run yet. `PENDING_VERIFICATION` requests never occupy. Tenant and site are explicit,
 * so the public booking path never relies on an ambient site.
 */
export async function findOccupyingHolds(
  db: Pick<Prisma.TransactionClient, 'workshopBookingRequest'>,
  input: {
    tenantId: string;
    siteId: string;
    now: Date;
    bayId?: string;
    overlapping?: { from: Date; to: Date };
    excludeRequestId?: string;
  },
): Promise<BookingHoldWindow[]> {
  const rows = await db.workshopBookingRequest.findMany({
    where: {
      tenant_id: input.tenantId,
      site_id: input.siteId,
      status: WorkshopBookingRequestStatus.HELD,
      hold_expires_at: { gt: input.now },
      bay_id: input.bayId ?? { not: null },
      ...(input.overlapping
        ? {
            scheduled_start_at: { lt: input.overlapping.to },
            scheduled_end_at: { gt: input.overlapping.from },
          }
        : {}),
      ...(input.excludeRequestId
        ? { id: { not: input.excludeRequestId } }
        : {}),
    },
    select: {
      id: true,
      customer_name: true,
      bay_id: true,
      scheduled_start_at: true,
      scheduled_end_at: true,
    },
  });
  return rows.flatMap((row) =>
    row.bay_id && row.scheduled_start_at && row.scheduled_end_at
      ? [
          {
            id: row.id,
            bayId: row.bay_id,
            start: row.scheduled_start_at,
            end: row.scheduled_end_at,
            customerName: row.customer_name,
          },
        ]
      : [],
  );
}

/** Staff scheduling onto a bay another order occupies in that window (AUT-2065). */
export const WORKSHOP_BAY_OCCUPIED_CODE = 'WORKSHOP_BAY_OCCUPIED';

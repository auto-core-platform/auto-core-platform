import { ConflictException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

export const WORKSHOP_SCHEDULE_CHANGED_CODE = 'WORKSHOP_SCHEDULE_CHANGED';

/**
 * The appointment the caller saw before it asked for the change (AUT-4121). Undefined = not checked;
 * a null start and end mean the caller saw no planned window.
 */
export interface ExpectedSchedule {
  expectedBayId?: string | null;
  expectedScheduledStartAt?: string | null;
  expectedScheduledEndAt?: string | null;
}

function instantWhere(value: string | null): Date | null {
  return value === null ? null : new Date(value);
}

/** Condition for the write itself, so a change committed after the check still blocks it. */
export function expectedScheduleWhere({
  expectedBayId,
  expectedScheduledStartAt: start,
  expectedScheduledEndAt: end,
}: ExpectedSchedule): Prisma.WorkshopOrderWhereInput {
  const bay = expectedBayId !== undefined && { bay_id: expectedBayId };
  if (start === null && end === null) {
    return {
      ...bay,
      OR: [{ scheduled_start_at: null }, { scheduled_end_at: null }],
    };
  }
  return {
    ...bay,
    ...(start !== undefined && { scheduled_start_at: instantWhere(start) }),
    ...(end !== undefined && { scheduled_end_at: instantWhere(end) }),
  };
}

type CurrentSchedule = {
  bay_id: string | null;
  scheduled_start_at: Date | null;
  scheduled_end_at: Date | null;
};

function sameInstant(expected: string | null, current: Date | null): boolean {
  if (expected === null || current === null) return expected === current;
  return new Date(expected).getTime() === current.getTime();
}

function isScheduleStale(
  {
    expectedBayId,
    expectedScheduledStartAt: start,
    expectedScheduledEndAt: end,
  }: ExpectedSchedule,
  current: CurrentSchedule,
): boolean {
  if (expectedBayId !== undefined && current.bay_id !== expectedBayId) {
    return true;
  }
  if (start === null && end === null) {
    return Boolean(current.scheduled_start_at && current.scheduled_end_at);
  }
  return (
    (start !== undefined && !sameInstant(start, current.scheduled_start_at)) ||
    (end !== undefined && !sameInstant(end, current.scheduled_end_at))
  );
}

/** Throws 409 naming the current appointment when it is no longer what the caller saw. */
export async function assertScheduleUnchanged(
  tx: Prisma.TransactionClient,
  params: {
    tenantId: string;
    siteId: string;
    orderId: string;
    expected: ExpectedSchedule;
  },
): Promise<void> {
  const { tenantId, siteId, orderId, expected } = params;
  if (Object.keys(expectedScheduleWhere(expected)).length === 0) return;

  const current = await tx.workshopOrder.findFirst({
    where: { id: orderId, tenant_id: tenantId, site_id: siteId },
    select: {
      order_number: true,
      bay_id: true,
      scheduled_start_at: true,
      scheduled_end_at: true,
    },
  });
  // A vanished order is reported as not found by the write.
  if (!current || !isScheduleStale(expected, current)) return;

  throw new ConflictException({
    code: WORKSHOP_SCHEDULE_CHANGED_CODE,
    message: 'The appointment was changed in the meantime.',
    orderNumber: current.order_number,
    bayId: current.bay_id ?? undefined,
    startAt: current.scheduled_start_at?.toISOString(),
    endAt: current.scheduled_end_at?.toISOString(),
  });
}

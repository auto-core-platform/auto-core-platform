import { BadRequestException } from '@nestjs/common';
import type { LoanerBookingStatus, Prisma } from '@prisma/client';

export const LOANER_BOOKING_LIST_DEFAULT_LIMIT = 100;

export type LoanerBookingListFilters = {
  loanerVehicleId?: string;
  from?: string;
  to?: string;
  statuses?: LoanerBookingStatus[];
  limit?: number;
  cursor?: string;
};

type CursorPosition = { plannedFrom: Date; id: string };

export function encodeLoanerBookingCursor(row: {
  planned_from: Date;
  id: string;
}): string {
  return Buffer.from(
    JSON.stringify({ f: row.planned_from.toISOString(), i: row.id }),
  ).toString('base64url');
}

function decodeLoanerBookingCursor(cursor: string): CursorPosition {
  try {
    const raw = JSON.parse(
      Buffer.from(cursor, 'base64url').toString('utf8'),
    ) as { f?: unknown; i?: unknown };
    const plannedFrom = new Date(String(raw.f));
    if (typeof raw.i !== 'string' || Number.isNaN(plannedFrom.getTime())) {
      throw new Error('invalid');
    }
    return { plannedFrom, id: raw.i };
  } catch {
    throw new BadRequestException('Invalid loaner booking cursor');
  }
}

/** Tenant and site scope come first; every filter only narrows it. */
export function buildLoanerBookingListWhere(
  tenantId: string,
  siteId: string,
  filters: LoanerBookingListFilters,
): Prisma.LoanerBookingWhereInput {
  const and: Prisma.LoanerBookingWhereInput[] = [];
  if (filters.from) and.push({ planned_to: { gte: new Date(filters.from) } });
  if (filters.to) and.push({ planned_from: { lte: new Date(filters.to) } });
  if (filters.cursor) {
    const { plannedFrom, id } = decodeLoanerBookingCursor(filters.cursor);
    and.push({
      OR: [
        { planned_from: { lt: plannedFrom } },
        { planned_from: plannedFrom, id: { lt: id } },
      ],
    });
  }
  return {
    tenant_id: tenantId,
    loaner_vehicle: { site_id: siteId },
    ...(filters.loanerVehicleId
      ? { loaner_vehicle_id: filters.loanerVehicleId }
      : {}),
    ...(filters.statuses?.length ? { status: { in: filters.statuses } } : {}),
    ...(and.length ? { AND: and } : {}),
  };
}

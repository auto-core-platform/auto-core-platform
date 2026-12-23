import { BadRequestException } from '@nestjs/common';
import type { LoanerBookingStatus, Prisma } from '@prisma/client';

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

/**
 * A booking covers the time it was really out: from the hand-over to the return, an open loan until
 * now (AUT-3984). Only a booking that was never handed over is matched by its planned period.
 */
function buildPeriodWhere(
  from: Date | undefined,
  to: Date | undefined,
  now: Date,
): Prisma.LoanerBookingWhereInput {
  const openLoanStillRuns = !from || from <= now;
  return {
    OR: [
      {
        handed_over_at: { not: null, ...(to ? { lte: to } : {}) },
        ...(from
          ? {
              OR: [
                { returned_at: { gte: from } },
                ...(openLoanStillRuns ? [{ returned_at: null }] : []),
              ],
            }
          : {}),
      },
      {
        handed_over_at: null,
        ...(from ? { planned_to: { gte: from } } : {}),
        ...(to ? { planned_from: { lte: to } } : {}),
      },
    ],
  };
}

/** Tenant and site scope come first; every filter only narrows it. */
export function buildLoanerBookingListWhere(
  tenantId: string,
  siteId: string,
  filters: LoanerBookingListFilters,
  now: Date,
): Prisma.LoanerBookingWhereInput {
  const and: Prisma.LoanerBookingWhereInput[] = [];
  if (filters.from || filters.to) {
    and.push(
      buildPeriodWhere(
        filters.from ? new Date(filters.from) : undefined,
        filters.to ? new Date(filters.to) : undefined,
        now,
      ),
    );
  }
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

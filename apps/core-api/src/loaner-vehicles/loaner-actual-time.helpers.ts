import { LoanerBookingStatus, type Prisma } from '@prisma/client';
import {
  loanerReturnTimeBeforeHandoverException,
  loanerTimeInFutureException,
  loanerTimeOverlapException,
  loanerTimeReasonRequiredException,
} from './loaner.errors.js';

/** A time further back than this needs a reason (AUT-4628). */
export const LOANER_TIME_REASON_THRESHOLD_MS = 15 * 60_000;
/** A browser clock slightly ahead of the server is not a time in the future. */
const CLOCK_SKEW_MS = 60_000;

/** Entries have minute precision: the same minute as `bound` counts as `bound`. */
const floorMinute = (value: Date) =>
  new Date(Math.floor(value.getTime() / 60_000) * 60_000);

/** The entered instant, or now when none was entered; a later one is refused. */
export function resolveLoanerActualTime(
  entered: string | undefined,
  now: Date,
): Date {
  if (!entered) return now;
  const time = new Date(entered);
  if (time.getTime() - now.getTime() > CLOCK_SKEW_MS) {
    throw loanerTimeInFutureException();
  }
  return time > now ? now : time;
}

export function assertLoanerTimeReason(
  time: Date,
  now: Date,
  reason: string | undefined,
): void {
  if (
    !reason &&
    now.getTime() - time.getTime() > LOANER_TIME_REASON_THRESHOLD_MS
  ) {
    throw loanerTimeReasonRequiredException();
  }
}

/** A return is never before its handover. */
export function boundLoanerReturnTime(
  returnedAt: Date,
  handedOverAt: Date | null,
): Date {
  if (!handedOverAt || returnedAt >= handedOverAt) return returnedAt;
  if (returnedAt < floorMinute(handedOverAt)) {
    throw loanerReturnTimeBeforeHandoverException();
  }
  return handedOverAt;
}

/**
 * The car is with one driver at a time: `from`..`to` (open while out) must not overlap another loan.
 * Returns the start, moved to the previous return when both fall into the same minute.
 */
export async function assertLoanerTimeFree(
  client: Pick<Prisma.TransactionClient, 'loanerBooking'>,
  input: {
    tenantId: string;
    loanerVehicleId: string;
    bookingId: string;
    from: Date;
    to: Date | null;
  },
): Promise<Date> {
  const { from, to } = input;
  const others = await client.loanerBooking.findMany({
    where: {
      tenant_id: input.tenantId,
      loaner_vehicle_id: input.loanerVehicleId,
      id: { not: input.bookingId },
      // An open start cannot meet another open loan: the on-loan rule reports that one.
      status: to
        ? {
            in: [LoanerBookingStatus.HANDED_OVER, LoanerBookingStatus.RETURNED],
          }
        : LoanerBookingStatus.RETURNED,
      handed_over_at: to ? { lt: to } : { not: null },
      OR: [{ returned_at: null }, { returned_at: { gt: from } }],
    },
    select: { handed_over_at: true, returned_at: true },
    orderBy: { handed_over_at: 'asc' },
  });
  let start = from;
  for (const other of others) {
    if (other.returned_at && floorMinute(other.returned_at) <= from) {
      if (other.returned_at > start) start = other.returned_at;
    } else {
      throw loanerTimeOverlapException(other.handed_over_at ?? from);
    }
  }
  return start;
}

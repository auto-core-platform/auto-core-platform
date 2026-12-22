import { ConflictException } from '@nestjs/common';
import {
  WorkshopBookingRequestStatus,
  WorkshopOrderStatus,
  type Prisma,
  type WorkshopHoliday,
  type WorkshopOpeningHour,
} from '@prisma/client';
import {
  breakMinutes,
  effectiveHours,
} from '../workshop/workshop-planner.hours.js';
import {
  addIsoDays,
  formatLocalDate,
  parseHhMm,
  parseLocalDate,
  zonedWallClockToUtc,
} from '../workshop/workshop-planner.time.js';
import {
  MAX_HOLDS_PER_PERSON,
  ONLINE_BOOKING_CONTACT_WORKSHOP_CODE,
} from './online-booking.constants.js';

/** A slug resolved to its site, with the site's online booking limits flattened. */
export type PublicBookingSite = {
  tenantId: string;
  siteId: string;
  dailyOnlineCap: number;
  maxOpenHolds: number;
  onlineSharePercent: number;
  holdTtlHours: number;
  minLeadHours: number;
  maxDaysAhead: number;
};

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

/**
 * Booking window of ADR-0041 §6.6: `[now + minLeadHours, now + maxDaysAhead]`. The single source for the public slot
 * list and the booking check, so the list never offers a slot outside the booking window the check uses (AUT-2516). Contradicting
 * limits (lead beyond horizon) leave no start inside the window.
 */
export function isInsideBookingWindow(
  start: Date,
  now: Date,
  limits: Pick<PublicBookingSite, 'minLeadHours' | 'maxDaysAhead'>,
): boolean {
  return (
    start.getTime() >= now.getTime() + limits.minLeadHours * HOUR_MS &&
    start.getTime() <= now.getTime() + limits.maxDaysAhead * DAY_MS
  );
}

/** True when the lead time swallows the whole horizon: no start can ever be booked (AUT-2630). */
export function isBookingWindowEmpty(
  limits: Pick<PublicBookingSite, 'minLeadHours' | 'maxDaysAhead'>,
): boolean {
  return limits.minLeadHours * HOUR_MS > limits.maxDaysAhead * DAY_MS;
}

export type CapacityContext = {
  tx: Prisma.TransactionClient;
  site: PublicBookingSite;
  now: Date;
  slotStart: Date;
  durationMinutes: number;
  timeZone: string;
  holidays: WorkshopHoliday[];
  openingHours: WorkshopOpeningHour[];
  activeBayCount: number;
  emailNormalized: string;
  plateNormalized: string;
};

/** One generic answer for every limit, so the page never says which limit was hit (ADR-0041 §9.5). */
export function contactWorkshopError(): ConflictException {
  return new ConflictException({
    code: ONLINE_BOOKING_CONTACT_WORKSHOP_CODE,
    message: 'Please contact the workshop.',
  });
}

function localDayBounds(ctx: CapacityContext): {
  isoDate: string;
  start: Date;
  end: Date;
} {
  const isoDate = formatLocalDate(ctx.slotStart, ctx.timeZone);
  const day = parseLocalDate(isoDate);
  const next = parseLocalDate(addIsoDays(isoDate, 1));
  return {
    isoDate,
    start: zonedWallClockToUtc(
      ctx.timeZone,
      day.year,
      day.month,
      day.day,
      0,
      0,
    ),
    end: zonedWallClockToUtc(
      ctx.timeZone,
      next.year,
      next.month,
      next.day,
      0,
      0,
    ),
  };
}

type BookedWindow = {
  scheduled_start_at: Date | null;
  scheduled_end_at: Date | null;
};

/**
 * ADR-0041 §6: the online bookings of one local day are the unexpired holds plus the orders created from an online
 * request. An accepted booking counts through its order (AUT-3781): on the order's current day, not once it is
 * cancelled, and a request added to an existing order never counts.
 */
async function findOnlineBookingsOfDay(
  ctx: CapacityContext,
  day: { start: Date; end: Date },
): Promise<BookedWindow[]> {
  const startsThatDay = { gte: day.start, lt: day.end };
  const select = { scheduled_start_at: true, scheduled_end_at: true } as const;
  const holds = await ctx.tx.workshopBookingRequest.findMany({
    where: {
      tenant_id: ctx.site.tenantId,
      site_id: ctx.site.siteId,
      scheduled_start_at: startsThatDay,
      status: WorkshopBookingRequestStatus.HELD,
      hold_expires_at: { gt: ctx.now },
    },
    select,
  });
  const orders = await ctx.tx.workshopOrder.findMany({
    where: {
      tenant_id: ctx.site.tenantId,
      site_id: ctx.site.siteId,
      scheduled_start_at: startsThatDay,
      online_booking_request_id: { not: null },
      status: { not: WorkshopOrderStatus.CANCELLED },
    },
    select,
  });
  return [...holds, ...orders];
}

function bookableMinutesOfDay(ctx: CapacityContext, isoDate: string): number {
  const hours = effectiveHours(isoDate, ctx.holidays, ctx.openingHours);
  if (hours.isClosed || !hours.openTime || !hours.closeTime) {
    return 0;
  }
  const open = parseHhMm(hours.openTime);
  const close = parseHhMm(hours.closeTime);
  const perBay =
    close.hour * 60 +
    close.minute -
    (open.hour * 60 + open.minute) -
    breakMinutes(hours);
  return Math.max(0, perBay) * ctx.activeBayCount;
}

/**
 * ADR-0041 §6.2-6.5. Runs inside the booking transaction after the site row lock, so the counts cannot move
 * under it. Any limit hit gives the same generic error.
 */
export async function assertWithinOnlineLimits(
  ctx: CapacityContext,
): Promise<void> {
  const holdWhere: Prisma.WorkshopBookingRequestWhereInput = {
    tenant_id: ctx.site.tenantId,
    site_id: ctx.site.siteId,
    status: WorkshopBookingRequestStatus.HELD,
    hold_expires_at: { gt: ctx.now },
  };

  const openHolds = await ctx.tx.workshopBookingRequest.count({
    where: holdWhere,
  });
  if (openHolds + 1 > ctx.site.maxOpenHolds) {
    throw contactWorkshopError();
  }

  const sameContact = await ctx.tx.workshopBookingRequest.count({
    where: {
      ...holdWhere,
      OR: [
        { email_normalized: ctx.emailNormalized },
        { plate_normalized: ctx.plateNormalized },
      ],
    },
  });
  if (sameContact + 1 > MAX_HOLDS_PER_PERSON) {
    throw contactWorkshopError();
  }

  const day = localDayBounds(ctx);
  const sameDay = await findOnlineBookingsOfDay(ctx, day);
  if (sameDay.length + 1 > ctx.site.dailyOnlineCap) {
    throw contactWorkshopError();
  }

  const usedMinutes = sameDay.reduce(
    (sum, row) =>
      row.scheduled_start_at && row.scheduled_end_at
        ? sum +
          (row.scheduled_end_at.getTime() - row.scheduled_start_at.getTime()) /
            60_000
        : sum,
    0,
  );
  const bookable = bookableMinutesOfDay(ctx, day.isoDate);
  if (
    (usedMinutes + ctx.durationMinutes) * 100 >
    ctx.site.onlineSharePercent * bookable
  ) {
    throw contactWorkshopError();
  }
}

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
  breakWindow,
  type TimeWindow,
} from '../workshop/workshop-planner.window.js';
import {
  MAX_HOLDS_PER_PERSON,
  ONLINE_BOOKING_CONTACT_WORKSHOP_CODE,
  ONLINE_BOOKING_DAY_FULL_CODE,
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

/**
 * One generic answer for the open-hold and per-person limits, so the page never says which one was hit
 * (ADR-0041 §9.5).
 */
export function contactWorkshopError(): ConflictException {
  return new ConflictException({
    code: ONLINE_BOOKING_CONTACT_WORKSHOP_CODE,
    message: 'Please contact the workshop.',
  });
}

/** Daily cap or online share of the chosen day reached: the customer can pick another day (AUT-3432). */
function dayFullError(): ConflictException {
  return new ConflictException({
    code: ONLINE_BOOKING_DAY_FULL_CODE,
    message: 'This day is fully booked online.',
  });
}

type BookingCountDb = Pick<
  Prisma.TransactionClient,
  'workshopBookingRequest' | 'workshopOrder'
>;

type DayBooking = {
  scheduled_start_at: Date | null;
  scheduled_end_at: Date | null;
};

/** What the daily cap and the online share of ADR-0041 §6.2 and §6.5 are measured against. */
export type OnlineDayRules = {
  site: Pick<PublicBookingSite, 'dailyOnlineCap' | 'onlineSharePercent'>;
  holidays: WorkshopHoliday[];
  openingHours: WorkshopOpeningHour[];
  activeBayCount: number;
  durationMinutes: number;
  timeZone: string;
};

function localMidnight(isoDate: string, timeZone: string): Date {
  const { year, month, day } = parseLocalDate(isoDate);
  return zonedWallClockToUtc(timeZone, year, month, day, 0, 0);
}

/**
 * ADR-0041 §6: the online bookings starting on the local days `firstDay` to `lastDay`, both included, are the
 * unexpired holds plus the orders created from an online request. An accepted booking counts through its order
 * (AUT-3781): on the order's current day, not once it is cancelled, and a request added to an existing order never
 * counts.
 */
async function findOnlineBookings(
  db: BookingCountDb,
  site: Pick<PublicBookingSite, 'tenantId' | 'siteId'>,
  now: Date,
  days: { firstDay: string; lastDay: string; timeZone: string },
): Promise<DayBooking[]> {
  const startsInRange = {
    gte: localMidnight(days.firstDay, days.timeZone),
    lt: localMidnight(addIsoDays(days.lastDay, 1), days.timeZone),
  };
  const select = { scheduled_start_at: true, scheduled_end_at: true } as const;
  const holds = await db.workshopBookingRequest.findMany({
    where: {
      tenant_id: site.tenantId,
      site_id: site.siteId,
      scheduled_start_at: startsInRange,
      status: WorkshopBookingRequestStatus.HELD,
      hold_expires_at: { gt: now },
    },
    select,
  });
  const orders = await db.workshopOrder.findMany({
    where: {
      tenant_id: site.tenantId,
      site_id: site.siteId,
      scheduled_start_at: startsInRange,
      online_booking_request_id: { not: null },
      status: { not: WorkshopOrderStatus.CANCELLED },
    },
    select,
  });
  return [...holds, ...orders];
}

function bookableMinutesOfDay(rules: OnlineDayRules, isoDate: string): number {
  const hours = effectiveHours(isoDate, rules.holidays, rules.openingHours);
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
  return Math.max(0, perBay) * rules.activeBayCount;
}

/** Length of a booking without the break it runs over (AUT-3440). */
function workMinutes(row: DayBooking, pause: TimeWindow | null): number {
  const { scheduled_start_at: start, scheduled_end_at: end } = row;
  if (!start || !end) {
    return 0;
  }
  const paused = pause
    ? Math.min(end.getTime(), pause.end.getTime()) -
      Math.max(start.getTime(), pause.start.getTime())
    : 0;
  return (end.getTime() - start.getTime() - Math.max(0, paused)) / 60_000;
}

/**
 * ADR-0041 §6.2 and §6.5: does this local day take one more online booking of this duration? The single source for
 * the public slot list and the booking check (AUT-3432).
 */
function dayHasOnlineRoom(
  isoDate: string,
  sameDay: DayBooking[],
  rules: OnlineDayRules,
): boolean {
  if (sameDay.length + 1 > rules.site.dailyOnlineCap) {
    return false;
  }
  const pause = breakWindow(
    rules.timeZone,
    isoDate,
    effectiveHours(isoDate, rules.holidays, rules.openingHours),
  );
  const usedMinutes = sameDay.reduce(
    (sum, row) => sum + workMinutes(row, pause),
    0,
  );
  return (
    (usedMinutes + rules.durationMinutes) * 100 <=
    rules.site.onlineSharePercent * bookableMinutesOfDay(rules, isoDate)
  );
}

/** Drops the slots of days that the booking check would reject. Bookings are loaded once for all days. */
export async function keepSlotsOnDaysWithOnlineRoom<
  T extends { startAt: Date },
>(
  db: BookingCountDb,
  slots: T[],
  context: OnlineDayRules & {
    site: PublicBookingSite;
    now: Date;
    timeZone: string;
  },
): Promise<T[]> {
  if (slots.length === 0) {
    return slots;
  }
  const { site, now, timeZone } = context;
  const dayOf = (start: Date) => formatLocalDate(start, timeZone);
  const days = [...new Set(slots.map((slot) => dayOf(slot.startAt)))].sort();
  const rows = await findOnlineBookings(db, site, now, {
    firstDay: days[0],
    lastDay: days[days.length - 1],
    timeZone,
  });
  const open = new Set(
    days.filter((day) =>
      dayHasOnlineRoom(
        day,
        rows.filter(
          (row) =>
            row.scheduled_start_at && dayOf(row.scheduled_start_at) === day,
        ),
        context,
      ),
    ),
  );
  return slots.filter((slot) => open.has(dayOf(slot.startAt)));
}

/**
 * ADR-0041 §6.2-6.5. Runs inside the booking transaction after the site row lock, so the counts cannot move
 * under it. Open-hold and per-person limits give the generic error, a full day says so.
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

  const isoDate = formatLocalDate(ctx.slotStart, ctx.timeZone);
  const sameDay = await findOnlineBookings(ctx.tx, ctx.site, ctx.now, {
    firstDay: isoDate,
    lastDay: isoDate,
    timeZone: ctx.timeZone,
  });
  if (!dayHasOnlineRoom(isoDate, sameDay, ctx)) {
    throw dayFullError();
  }
}

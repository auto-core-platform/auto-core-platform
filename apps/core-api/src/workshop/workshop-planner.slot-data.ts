import type { BayKind } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import { findOccupyingHolds } from './workshop-booking-holds.js';
import type { PlannerBookableOrder } from './workshop-planner.bookings.js';
import { loadMechanicFreeMinutes } from './workshop-planner.mechanic-hours.js';
import {
  plannerBayFilter,
  plannerOrderFilter,
} from './workshop-planner.queries.js';
import type { FindWorkshopSlotsInput } from './workshop-planner.slots.js';
import { effectiveHours } from './workshop-planner.hours.js';
import { formatLocalDate } from './workshop-planner.time.js';
import {
  breakWindow,
  workEnd,
  workMinutes,
  type PlannerRange,
} from './workshop-planner.window.js';
import type { WorkshopSettingsService } from './workshop-settings.service.js';

/** Everything the slot engine needs for one site, except the range and the duration. */
export type SiteSlotData = Omit<
  FindWorkshopSlotsInput,
  'range' | 'durationMinutes'
>;

/** Appointment duration rounded up to the site slot grid (ADR-0041 §2). */
export function roundUpToSlotGrid(
  durationMinutes: number,
  slotMinutes: number,
): number {
  return Math.ceil(durationMinutes / slotMinutes) * slotMinutes;
}

type SiteCalendar = Pick<
  FindWorkshopSlotsInput,
  'timeZone' | 'holidays' | 'openingHours'
>;

function pauseOfDay(start: Date, calendar: SiteCalendar) {
  const isoDate = formatLocalDate(start, calendar.timeZone);
  return breakWindow(
    calendar.timeZone,
    isoDate,
    effectiveHours(isoDate, calendar.holidays, calendar.openingHours),
  );
}

/** Work length of a booked window by the site calendar: the break it runs over does not count (AUT-3440). */
export function appointmentWorkMinutes(
  window: { start: Date; end: Date },
  calendar: SiteCalendar,
): number {
  return workMinutes(window, pauseOfDay(window.start, calendar));
}

/**
 * End of `durationMinutes` of work from `start` by the site calendar; later than start plus duration when the work
 * runs over the break (AUT-3440). Null when the start lies in the break.
 */
export function appointmentEnd(
  start: Date,
  durationMinutes: number,
  calendar: SiteCalendar,
): Date | null {
  return workEnd(start, durationMinutes, pauseOfDay(start, calendar));
}

/**
 * Loads bays, settings, holidays and scheduled orders of one site for the slot engine. Tenant and site are
 * explicit arguments: nothing here reads the request context, so callers without a session stay safe.
 */
export async function loadSiteSlotData(
  deps: { prisma: PrismaService; settings: WorkshopSettingsService },
  input: {
    tenantId: string;
    siteId: string;
    range: PlannerRange;
    bayId?: string;
    /** Only bays of this kind take part (appointment type requirement). */
    bayKind?: BayKind | null;
  },
): Promise<SiteSlotData> {
  const { tenantId, siteId, range, bayId, bayKind } = input;
  const now = new Date();
  const [bays, settings, holidays, orders, holds] = await Promise.all([
    deps.prisma.bay.findMany({
      where: {
        tenant_id: tenantId,
        site_id: siteId,
        ...plannerBayFilter(bayId, bayKind),
      },
      orderBy: [{ sort_order: 'asc' }, { name: 'asc' }],
      select: { id: true, kind: true, sort_order: true },
    }),
    deps.settings.getSettingsForSite(tenantId, siteId),
    deps.prisma.workshopHoliday.findMany({
      where: { tenant_id: tenantId, site_id: siteId },
    }),
    deps.prisma.workshopOrder.findMany({
      where: {
        tenant_id: tenantId,
        site_id: siteId,
        ...plannerOrderFilter(range, bayId, now),
      },
      select: {
        id: true,
        order_number: true,
        status: true,
        bay_id: true,
        mechanic_id: true,
        scheduled_start_at: true,
        scheduled_end_at: true,
        car_with_customer_since: true,
        vehicle: { select: { id: true, make: true, model: true, year: true } },
      },
    }),
    // Verified online holds occupy their bay like a booked order (ADR-0041 §6.1).
    findOccupyingHolds(deps.prisma, {
      tenantId,
      siteId,
      now,
      bayId,
      overlapping: { from: range.from, to: range.to },
    }),
  ]);
  const mechanicFreeMinutes = await loadMechanicFreeMinutes(deps.prisma, {
    tenantId,
    siteId,
    timeZone: settings.timezone,
    openingHours: settings.openingHours,
    holidays,
    range,
    now,
  });
  return {
    mechanicFreeMinutes,
    timeZone: settings.timezone,
    slotMinutes: settings.slot_minutes,
    bays,
    holidays,
    openingHours: settings.openingHours,
    orders: orders as PlannerBookableOrder[],
    holds,
    now,
  };
}

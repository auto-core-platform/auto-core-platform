import type {
  BayKind,
  WorkshopHoliday,
  WorkshopOpeningHour,
} from '@prisma/client';
import type { PlannerBookableOrder } from './workshop-planner.bookings.js';
import { floorOccupancy } from './workshop-floor-occupancy.js';
import { effectiveHours } from './workshop-planner.hours.js';
import { eachLocalDate, formatLocalDate } from './workshop-planner.time.js';
import {
  breakWindow,
  syntheticWindow,
  windowOverlaps,
  workEnd,
  type PlannerRange,
  type TimeWindow,
} from './workshop-planner.window.js';

export type WorkshopSlotCandidate = {
  bayId: string;
  startAt: Date;
  endAt: Date;
};

export type FindWorkshopSlotsInput = {
  timeZone: string;
  slotMinutes: number;
  range: PlannerRange;
  durationMinutes: number;
  /** In the settings order (`sort_order`, then name), which decides between bays of the same rank. */
  bays: { id: string; kind: BayKind; sort_order: number }[];
  holidays: WorkshopHoliday[];
  openingHours: WorkshopOpeningHour[];
  orders: PlannerBookableOrder[];
  /** Verified online holds; they occupy their bay like a booked order (ADR-0041 §6.1). */
  holds?: { bayId: string; start: Date; end: Date }[];
  /**
   * Free mechanic minutes per site-local date (AUT-3825). A day with fewer than the duration offers no slot;
   * absent means the site has no mechanics and only the bays count.
   */
  mechanicFreeMinutes?: ReadonlyMap<string, number>;
  now: Date;
};

/** At the same start a lift is offered first; the alignment rig and the wash bay come last (AUT-3842). */
const BAY_KIND_RANK: Record<BayKind, number> = {
  LIFT: 0,
  OTHER: 1,
  ALIGNMENT: 2,
  WASH: 2,
};

/** Preferred bay first; within one rank the settings order stays. */
export function baysByPreference(
  bays: FindWorkshopSlotsInput['bays'],
): FindWorkshopSlotsInput['bays'] {
  return [...bays].sort(
    (a, b) =>
      BAY_KIND_RANK[a.kind] - BAY_KIND_RANK[b.kind] ||
      a.sort_order - b.sort_order,
  );
}

/** Half-open overlap: touching endpoints do not overlap. */
export function halfOpenOverlaps(a: TimeWindow, b: TimeWindow): boolean {
  return a.start < b.end && a.end > b.start;
}

function isBookable(
  order: PlannerBookableOrder,
): order is PlannerBookableOrder & {
  bay_id: string;
  vehicle: NonNullable<PlannerBookableOrder['vehicle']>;
} {
  return Boolean(order.bay_id && order.vehicle);
}

function occupancyForOrder(
  order: PlannerBookableOrder & { bay_id: string },
  todayWindow: TimeWindow,
  range: PlannerRange,
  now: Date,
): TimeWindow | null {
  const occupancy = floorOccupancy(order, todayWindow, now);
  if (!occupancy) {
    return null;
  }
  // Orders without a planned window only count while today is in the searched range.
  const unscheduled = !order.scheduled_start_at || !order.scheduled_end_at;
  return unscheduled && !windowOverlaps(todayWindow, range)
    ? null
    : occupancy.window;
}

export function openingWindowForDay(
  timeZone: string,
  isoDate: string,
  holidays: WorkshopHoliday[],
  openingHours: WorkshopOpeningHour[],
): TimeWindow | null {
  const hours = effectiveHours(isoDate, holidays, openingHours);
  if (hours.isClosed) {
    return null;
  }
  if (!hours.openTime || !hours.closeTime) {
    return null;
  }
  return syntheticWindow(timeZone, isoDate, hours);
}

/** First opening-grid slot start at or after the searchable window lower bound. */
export function firstGridAlignedSlotStart(
  dayOpening: TimeWindow,
  searchable: TimeWindow,
  stepMs: number,
): number {
  let cursor = dayOpening.start.getTime();
  const floor = searchable.start.getTime();
  while (cursor < floor) {
    cursor += stepMs;
  }
  return cursor;
}

function intersectWindow(
  window: TimeWindow,
  range: PlannerRange,
): TimeWindow | null {
  const start = window.start > range.from ? window.start : range.from;
  const end = window.end < range.to ? window.end : range.to;
  if (end.getTime() <= start.getTime()) {
    return null;
  }
  return { start, end };
}

/** The slot's end when it fits the day: not after closing and not over another occupancy; otherwise null. */
function fittingEnd(
  start: Date,
  durationMinutes: number,
  day: { opening: TimeWindow; pause: TimeWindow | null },
  occupancies: TimeWindow[],
): Date | null {
  const end = workEnd(start, durationMinutes, day.pause);
  if (!end || end > day.opening.end) {
    return null;
  }
  const candidate = { start, end };
  return occupancies.some((occupied) => halfOpenOverlaps(candidate, occupied))
    ? null
    : end;
}

function addHoldOccupancies(
  occupanciesByBay: Map<string, TimeWindow[]>,
  holds: { bayId: string; start: Date; end: Date }[] = [],
): void {
  for (const hold of holds) {
    const list = occupanciesByBay.get(hold.bayId) ?? [];
    list.push({ start: hold.start, end: hold.end });
    occupanciesByBay.set(hold.bayId, list);
  }
}

/** The range's local dates on which the mechanics can still take the appointment. */
function staffedDates(input: FindWorkshopSlotsInput): string[] {
  const dates = eachLocalDate(input.range.from, input.range.to, input.timeZone);
  const free = input.mechanicFreeMinutes;
  return free
    ? dates.filter((date) => (free.get(date) ?? 0) >= input.durationMinutes)
    : dates;
}

/** Booked orders and online holds as the time windows that block each bay. */
export function bayOccupancies(
  input: FindWorkshopSlotsInput,
): Map<string, TimeWindow[]> {
  const todayLocal = formatLocalDate(input.now, input.timeZone);
  const todayHours = effectiveHours(
    todayLocal,
    input.holidays,
    input.openingHours,
  );
  const todayWindow = syntheticWindow(input.timeZone, todayLocal, todayHours);

  const occupanciesByBay = new Map<string, TimeWindow[]>();
  for (const order of input.orders) {
    if (!isBookable(order)) {
      continue;
    }
    const span = occupancyForOrder(order, todayWindow, input.range, input.now);
    if (!span) {
      continue;
    }
    const list = occupanciesByBay.get(order.bay_id) ?? [];
    list.push(span);
    occupanciesByBay.set(order.bay_id, list);
  }

  addHoldOccupancies(occupanciesByBay, input.holds);
  return occupanciesByBay;
}

/**
 * Lists free bay windows of at least `durationMinutes` of work inside site opening hours (the break is not work),
 * aligned to `slotMinutes`, using the same occupancy rules as the planner grid. Slots are sorted by start; at the
 * same start the preferred bay comes first.
 */
export function findWorkshopSlots(
  input: FindWorkshopSlotsInput,
): WorkshopSlotCandidate[] {
  const durationMs = input.durationMinutes * 60_000;
  const stepMs = input.slotMinutes * 60_000;
  if (durationMs <= 0 || stepMs <= 0) {
    return [];
  }

  const occupanciesByBay = bayOccupancies(input);

  const localDates = staffedDates(input);
  const slots: WorkshopSlotCandidate[] = [];

  const sortedBays = baysByPreference(input.bays);

  for (const bay of sortedBays) {
    const occupancies = occupanciesByBay.get(bay.id) ?? [];
    for (const isoDate of localDates) {
      const dayOpening = openingWindowForDay(
        input.timeZone,
        isoDate,
        input.holidays,
        input.openingHours,
      );
      if (!dayOpening) {
        continue;
      }
      const searchable = intersectWindow(dayOpening, input.range);
      if (!searchable) {
        continue;
      }
      const pause = breakWindow(
        input.timeZone,
        isoDate,
        effectiveHours(isoDate, input.holidays, input.openingHours),
      );
      const day = { opening: dayOpening, pause };
      let cursor = firstGridAlignedSlotStart(dayOpening, searchable, stepMs);
      const lastStart = searchable.end.getTime() - durationMs;
      while (cursor <= lastStart) {
        const start = new Date(cursor);
        const end = fittingEnd(start, input.durationMinutes, day, occupancies);
        if (
          end &&
          start >= input.range.from &&
          start >= input.now &&
          end <= input.range.to
        ) {
          slots.push({ bayId: bay.id, startAt: start, endAt: end });
        }
        cursor += stepMs;
      }
    }
  }

  // Stable: slots with the same start keep the bay preference order.
  slots.sort((a, b) => a.startAt.getTime() - b.startAt.getTime());
  return slots;
}

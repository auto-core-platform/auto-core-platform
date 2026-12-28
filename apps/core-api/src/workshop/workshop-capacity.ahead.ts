/**
 * AUT-3837: today's free hours start now. The part of today that has passed stays
 * in the available and booked day figures, but is no longer free.
 */
import { Prisma } from '@prisma/client';
import type { EffectiveHours } from './workshop-planner.hours.js';
import {
  parseHhMm,
  parseLocalDate,
  zonedWallClockToUtc,
} from './workshop-planner.time.js';
import {
  occupiedHours,
  openSegments,
  type TimeWindow,
} from './workshop-planner.window.js';

/** What is left of today's opening hours, without the break, in site time. */
export type DayAhead = {
  timezone: string;
  windows: TimeWindow[];
  /** Open hours that have already passed. */
  elapsedHours: Prisma.Decimal;
};

const END_OF_TIME = new Date(8.64e15);

export function dayAhead(input: {
  timezone: string;
  date: string;
  hours: EffectiveHours;
  now: Date;
}): DayAhead {
  const { timezone, date, hours, now } = input;
  const open = (start: Date) =>
    openSegments(timezone, date, hours, { start, end: END_OF_TIME });
  const windows = open(now);
  return {
    timezone,
    windows,
    elapsedHours: occupiedHours(open(new Date(0))).minus(
      occupiedHours(windows),
    ),
  };
}

/** Hours ahead on which none of the `occupied` windows stands. */
export function unoccupiedHoursAhead(
  ahead: DayAhead,
  occupied: TimeWindow[],
): Prisma.Decimal {
  return occupiedHours(ahead.windows).minus(hoursWithinAhead(ahead, occupied));
}

function hoursWithinAhead(
  ahead: DayAhead,
  windows: TimeWindow[],
): Prisma.Decimal {
  return occupiedHours(
    ahead.windows.flatMap((left) =>
      windows
        .map((window) => ({
          start: window.start > left.start ? window.start : left.start,
          end: window.end < left.end ? window.end : left.end,
        }))
        .filter((part) => part.start < part.end),
    ),
  );
}

/**
 * Today's booked labor that is still ahead: each row's hours by the share of its
 * standing time that lies ahead. A row without standing time counts in full, as
 * nothing says that its work is done.
 */
export function bookedHoursAhead(
  ahead: DayAhead,
  rows: {
    plannedLaborHours: Prisma.Decimal;
    occupiedWindows?: TimeWindow[];
  }[],
): Prisma.Decimal {
  return rows.reduce((sum, { plannedLaborHours, occupiedWindows = [] }) => {
    const standing = occupiedHours(occupiedWindows);
    return sum.plus(
      standing.isZero()
        ? plannedLaborHours
        : plannedLaborHours
            .mul(hoursWithinAhead(ahead, occupiedWindows))
            .div(standing),
    );
  }, new Prisma.Decimal(0));
}

/** Hours ahead up to a shift end ("16:30", site time); all of them without one. */
export function hoursAheadUntil(
  ahead: DayAhead,
  date: string,
  endTime: string | null,
): Prisma.Decimal {
  if (!endTime) {
    return occupiedHours(ahead.windows);
  }
  const { year, month, day } = parseLocalDate(date);
  const { hour, minute } = parseHhMm(endTime);
  const end = zonedWallClockToUtc(
    ahead.timezone,
    year,
    month,
    day,
    hour,
    minute,
  );
  return occupiedHours(
    ahead.windows
      .map((left) => ({
        start: left.start,
        end: left.end < end ? left.end : end,
      }))
      .filter((part) => part.start < part.end),
  );
}

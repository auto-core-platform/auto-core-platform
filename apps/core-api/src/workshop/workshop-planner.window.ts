import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { EffectiveHours } from './workshop-planner.hours.js';
import { WORKSHOP_DATE_OUT_OF_RANGE } from './workshop-board-handover.helpers.js';
import {
  formatLocalDate,
  formatUtcDate,
  isWithinWorkshopDateRange,
  parseHhMm,
  parseLocalDate,
  zonedWallClockToUtc,
} from './workshop-planner.time.js';

export const PLANNER_RANGE_INVALID = 'PLANNER_RANGE_INVALID';
export const PLANNER_RANGE_TOO_LARGE = 'PLANNER_RANGE_TOO_LARGE';

/** Language-neutral range error; the client translates the code (no internal "planner" wording for customers). */
function plannerRangeError(code: string, field?: string): BadRequestException {
  return new BadRequestException({
    code,
    message: code,
    ...(field ? { field_issues: [{ field, code: 'invalid_date' }] } : {}),
  });
}

const MAX_RANGE_MS = 8 * 24 * 60 * 60 * 1000;

export type PlannerRange = { from: Date; to: Date };
export type TimeWindow = { start: Date; end: Date };

/** Parses the planner query into a `[from, to)` range, rejecting empty or over-long windows. */
export function parsePlannerRange(query: {
  from?: string;
  to?: string;
}): PlannerRange {
  const from = parsePlannerInstant(query.from, 'from');
  const to = parsePlannerInstant(query.to, 'to');
  if (to.getTime() <= from.getTime()) {
    throw plannerRangeError(PLANNER_RANGE_INVALID);
  }
  if (to.getTime() - from.getTime() > MAX_RANGE_MS) {
    throw plannerRangeError(PLANNER_RANGE_TOO_LARGE);
  }
  return { from, to };
}

function parsePlannerInstant(value: string | undefined, field: string): Date {
  if (!value) {
    throw plannerRangeError(PLANNER_RANGE_INVALID, field);
  }
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    throw plannerRangeError(PLANNER_RANGE_INVALID, field);
  }
  if (
    !isWithinWorkshopDateRange(formatUtcDate(parsed), formatUtcDate(new Date()))
  ) {
    throw new BadRequestException({
      code: WORKSHOP_DATE_OUT_OF_RANGE,
      message: `${field} is outside the allowed range`,
    });
  }
  return parsed;
}

/** Local calendar days at each edge of the range, as UTC midnights (leave dates are date-only). */
export function plannerLeaveBounds(
  range: PlannerRange,
  timeZone: string,
): { fromLocalDate: Date; toLocalDate: Date } {
  return {
    fromLocalDate: new Date(
      `${formatLocalDate(range.from, timeZone)}T00:00:00.000Z`,
    ),
    toLocalDate: new Date(
      `${formatLocalDate(new Date(range.to.getTime() - 1), timeZone)}T00:00:00.000Z`,
    ),
  };
}

export function windowOverlaps(span: TimeWindow, range: PlannerRange): boolean {
  return span.start < range.to && span.end > range.from;
}

/**
 * Bay occupancy span for one local day: the opening hours when open, otherwise the
 * whole local day so closed days still block the floor.
 */
export function syntheticWindow(
  timeZone: string,
  isoDate: string,
  hours: EffectiveHours,
): TimeWindow {
  const { year, month, day } = parseLocalDate(isoDate);
  if (hours.isClosed || !hours.openTime || !hours.closeTime) {
    return {
      start: zonedWallClockToUtc(timeZone, year, month, day, 0, 0),
      end: zonedWallClockToUtc(timeZone, year, month, day + 1, 0, 0),
    };
  }
  const open = parseHhMm(hours.openTime);
  const close = parseHhMm(hours.closeTime);
  return {
    start: zonedWallClockToUtc(
      timeZone,
      year,
      month,
      day,
      open.hour,
      open.minute,
    ),
    end: zonedWallClockToUtc(
      timeZone,
      year,
      month,
      day,
      close.hour,
      close.minute,
    ),
  };
}

/** The day's break as a UTC window, or null when there is none. */
export function breakWindow(
  timeZone: string,
  isoDate: string,
  hours: EffectiveHours,
): TimeWindow | null {
  if (hours.isClosed || !hours.breakStart || !hours.breakEnd) {
    return null;
  }
  const { year, month, day } = parseLocalDate(isoDate);
  const start = parseHhMm(hours.breakStart);
  const end = parseHhMm(hours.breakEnd);
  return {
    start: zonedWallClockToUtc(
      timeZone,
      year,
      month,
      day,
      start.hour,
      start.minute,
    ),
    end: zonedWallClockToUtc(timeZone, year, month, day, end.hour, end.minute),
  };
}

/**
 * When work of `durationMinutes` starting at `start` ends on the day: it may run over the break, which moves the end
 * by the break's length (AUT-3440). Null when the start lies in the break; the end never does.
 */
export function workEnd(
  start: Date,
  durationMinutes: number,
  pause: TimeWindow | null,
): Date | null {
  const end = new Date(start.getTime() + durationMinutes * 60_000);
  if (!pause || start >= pause.end || end <= pause.start) {
    return end;
  }
  return start >= pause.start
    ? null
    : new Date(end.getTime() + pause.end.getTime() - pause.start.getTime());
}

/** Minutes of `span` without the day's break (AUT-3440): the work length of a window that runs over it. */
export function workMinutes(
  span: TimeWindow,
  pause: TimeWindow | null,
): number {
  const paused = pause
    ? Math.min(span.end.getTime(), pause.end.getTime()) -
      Math.max(span.start.getTime(), pause.start.getTime())
    : 0;
  return (
    (span.end.getTime() - span.start.getTime() - Math.max(0, paused)) / 60_000
  );
}

/** The parts of `span` inside the day's opening hours, without the break; none on a closed day. */
export function openSegments(
  timeZone: string,
  isoDate: string,
  hours: EffectiveHours,
  span: TimeWindow,
): TimeWindow[] {
  if (hours.isClosed || !hours.openTime || !hours.closeTime) {
    return [];
  }
  const open = syntheticWindow(timeZone, isoDate, hours);
  const pause = breakWindow(timeZone, isoDate, hours);
  const parts = pause
    ? [
        { start: open.start, end: pause.start },
        { start: pause.end, end: open.end },
      ]
    : [open];
  return parts
    .map((part) => ({
      start: part.start > span.start ? part.start : span.start,
      end: part.end < span.end ? part.end : span.end,
    }))
    .filter((part) => part.start < part.end);
}

/** Hours covered by the windows; overlapping windows count once. */
export function occupiedHours(windows: TimeWindow[]): Prisma.Decimal {
  const sorted = [...windows].sort(
    (a, b) => a.start.getTime() - b.start.getTime(),
  );
  let covered = 0;
  let until = Number.NEGATIVE_INFINITY;
  for (const { start, end } of sorted) {
    covered += Math.max(0, end.getTime() - Math.max(start.getTime(), until));
    until = Math.max(until, end.getTime());
  }
  return new Prisma.Decimal(covered).div(3_600_000);
}

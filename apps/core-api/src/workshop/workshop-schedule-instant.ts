import { BadRequestException } from '@nestjs/common';
import { WORKSHOP_DATE_OUT_OF_RANGE as WORKSHOP_DATE_OUT_OF_RANGE_CODE } from './workshop-board-handover.helpers.js';
import {
  addIsoDays,
  formatLocalDate,
  isValidIsoDate,
  zonedWallClockToUtc,
} from './workshop-planner.time.js';

/** Zone-less schedule values (date only or date-time without offset) are read as this zone, never the server's (AUT-2514). */
export const SCHEDULE_INPUT_TIME_ZONE = 'Europe/Vienna';

export const WORKSHOP_DURATION_TOO_LONG_CODE = 'WORKSHOP_DURATION_TOO_LONG';

/** A schedule may start this many days (about a year) before today and this many days after. */
const PAST_DAYS = 365;
const FUTURE_DAYS = 730;
/** Longest accepted order window (multi-day orders stay allowed). */
export const MAX_SCHEDULE_DAYS = 14;

const WALL_CLOCK =
  /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:[.,](\d{1,9}))?)?)?$/;

/**
 * Parses a schedule instant. A value with an offset or `Z` keeps its instant; a plain date is midnight
 * Europe/Vienna and a date-time without offset is Vienna wall-clock time. Unparsable input gives an Invalid Date.
 */
export function parseScheduleInstant(raw: string): Date {
  const match = WALL_CLOCK.exec(raw.trim());
  if (!match) {
    return new Date(raw);
  }
  const [, year, month, day, hour = '0', minute = '0', second = '0', fraction] =
    match;
  if (
    !isValidIsoDate(`${year}-${month}-${day}`) ||
    Number(hour) > 23 ||
    Number(minute) > 59 ||
    Number(second) > 59
  ) {
    return new Date(Number.NaN);
  }
  const base = zonedWallClockToUtc(
    SCHEDULE_INPUT_TIME_ZONE,
    Number(year),
    Number(month),
    Number(day),
    Number(hour),
    Number(minute),
  );
  const millis = Number(`0.${fraction ?? '0'}`) * 1000;
  return new Date(base.getTime() + Number(second) * 1000 + Math.floor(millis));
}

function dateOutOfRange(): BadRequestException {
  return new BadRequestException({
    code: WORKSHOP_DATE_OUT_OF_RANGE_CODE,
    message: WORKSHOP_DATE_OUT_OF_RANGE_CODE,
  });
}

/** Rejects a window outside today −1 year … +2 years (Vienna days) or longer than 14 days. */
export function assertScheduleWindowPlausible(
  start: Date,
  end: Date,
  now: Date = new Date(),
): void {
  const today = formatLocalDate(now, SCHEDULE_INPUT_TIME_ZONE);
  const earliest = addIsoDays(today, -PAST_DAYS);
  const latest = addIsoDays(today, FUTURE_DAYS);
  for (const value of [start, end]) {
    const day = formatLocalDate(value, SCHEDULE_INPUT_TIME_ZONE);
    if (day < earliest || day > latest) {
      throw dateOutOfRange();
    }
  }
  if (end.getTime() - start.getTime() > MAX_SCHEDULE_DAYS * 86_400_000) {
    throw new BadRequestException({
      code: WORKSHOP_DURATION_TOO_LONG_CODE,
      message: WORKSHOP_DURATION_TOO_LONG_CODE,
    });
  }
}

/** Checks the window an order ends up with when a PATCH changes start or end: valid dates, end after start, plausible. */
export function assertResolvedWindowPlausible(
  start: Date | null,
  end: Date | null,
): void {
  if (!start || !end) {
    return;
  }
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    throw new BadRequestException({
      code: 'VALIDATION_FAILED',
      message: 'Validation failed',
      field_issues: [{ field: 'scheduledStartAt', code: 'invalid_date' }],
    });
  }
  if (end <= start) {
    throw new BadRequestException({
      code: 'WORKSHOP_SCHEDULE_END_BEFORE_START',
      message: 'WORKSHOP_SCHEDULE_END_BEFORE_START',
    });
  }
  assertScheduleWindowPlausible(start, end);
}

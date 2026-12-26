import { BadRequestException } from '@nestjs/common';
import { effectiveHours } from './workshop-planner.hours.js';
import {
  formatLocalDate,
  parseLocalDate,
  zonedWallClockToUtc,
} from './workshop-planner.time.js';

/** AUT-4622: when the customer brings the car, separate from the start of the work. Pure rules. */

export const WORKSHOP_BRING_AFTER_START_CODE = 'WORKSHOP_BRING_AFTER_START';
export const WORKSHOP_BRING_TOO_EARLY_CODE = 'WORKSHOP_BRING_TOO_EARLY';
export const WORKSHOP_BRING_OUTSIDE_HOURS_CODE = 'WORKSHOP_BRING_OUTSIDE_HOURS';

const MAX_DAYS_BEFORE_WORK = 7;
const DAY_MS = 24 * 60 * 60_000;

export type BringCalendar = {
  timeZone: string;
  holidays: Parameters<typeof effectiveHours>[1];
  openingHours: Parameters<typeof effectiveHours>[2];
};

/** The time the customer is told: the bring time, else the start of the work. */
export function effectiveBringAt(order: {
  bring_at?: Date | null;
  scheduled_start_at: Date;
}): Date {
  const { bring_at, scheduled_start_at } = order;
  return bring_at && bring_at <= scheduled_start_at
    ? bring_at
    : scheduled_start_at;
}

export function atLocalTime(
  isoDate: string,
  time: string,
  timeZone: string,
): Date {
  const { year, month, day } = parseLocalDate(isoDate);
  const [hour, minute] = time.split(':').map(Number);
  return zonedWallClockToUtc(timeZone, year, month, day, hour, minute);
}

/** A typed time moved with the work: same clock time, the same number of days before the start (summer time safe). */
export function bringAtShiftedWith(input: {
  bringAt: Date;
  from: Date;
  to: Date;
  timeZone: string;
}): Date {
  const { bringAt, from, to, timeZone } = input;
  const dayOf = (at: Date) => {
    const { year, month, day } = parseLocalDate(formatLocalDate(at, timeZone));
    return Date.UTC(year, month - 1, day);
  };
  const shiftedDay = new Date(dayOf(bringAt) + dayOf(to) - dayOf(from));
  const time = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hourCycle: 'h23',
    hour: '2-digit',
    minute: '2-digit',
  }).format(bringAt);
  return atLocalTime(shiftedDay.toISOString().slice(0, 10), time, timeZone);
}

/** Opening window of the day of `at`; null on a closed day. */
export function openWindowOf(
  at: Date,
  calendar: BringCalendar,
): { open: Date; close: Date } | null {
  const date = formatLocalDate(at, calendar.timeZone);
  const hours = effectiveHours(date, calendar.holidays, calendar.openingHours);
  if (hours.isClosed || !hours.openTime || !hours.closeTime) return null;
  return {
    open: atLocalTime(date, hours.openTime, calendar.timeZone),
    close: atLocalTime(date, hours.closeTime, calendar.timeZone),
  };
}

/**
 * The site default for work that starts later that day, never before the workshop opens. Null means "same as the
 * work": no default, a waiting customer, work that starts at or before the default, or a default that has passed.
 */
export function ruleBringAt(input: {
  start: Date;
  defaultTime: string | null;
  customerWaits: boolean;
  calendar: BringCalendar;
  now: Date;
}): Date | null {
  const { start, defaultTime, customerWaits, calendar, now } = input;
  if (customerWaits || !defaultTime) return null;
  const date = formatLocalDate(start, calendar.timeZone);
  const preferred = atLocalTime(date, defaultTime, calendar.timeZone);
  const window = openWindowOf(start, calendar);
  const at = window && window.open > preferred ? window.open : preferred;
  return window && at < start && at >= now ? at : null;
}

function refuse(code: string): never {
  throw new BadRequestException({ code, message: code });
}

/** A typed bring time: before the work, not too long before it, and within the opening hours unless a key drop. */
export function assertBringAtAllowed(input: {
  bringAt: Date;
  start: Date;
  keyDrop: boolean;
  calendar: BringCalendar;
}): void {
  const { bringAt, start, keyDrop, calendar } = input;
  if (bringAt > start) refuse(WORKSHOP_BRING_AFTER_START_CODE);
  if (start.getTime() - bringAt.getTime() > MAX_DAYS_BEFORE_WORK * DAY_MS) {
    refuse(WORKSHOP_BRING_TOO_EARLY_CODE);
  }
  if (keyDrop) return;
  const window = openWindowOf(bringAt, calendar);
  if (!window || bringAt < window.open || bringAt > window.close) {
    refuse(WORKSHOP_BRING_OUTSIDE_HOURS_CODE);
  }
}

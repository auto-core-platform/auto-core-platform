import {
  addIsoDays,
  isLeapYear,
  isoWeekdayFromUtcDate,
  parseLocalDate,
} from '../../workshop/workshop-planner.time.js';
import { DEFAULT_OPENING_HOURS } from '../../workshop/workshop-hours.defaults.js';

export interface CalendarOpeningHour {
  weekday: number;
  is_closed: boolean;
}

export interface CalendarHoliday {
  observed_on: Date;
  repeats_annually: boolean;
  is_closed: boolean;
}

export interface WorkingDayCalendar {
  openingHours: readonly CalendarOpeningHour[];
  holidays: readonly CalendarHoliday[];
}

/** Calendar days scanned before giving up on finding a working day. */
export const MAX_WORKING_DAY_SCAN_DAYS = 60;

const DEFAULT_CALENDAR_HOURS: readonly CalendarOpeningHour[] =
  DEFAULT_OPENING_HOURS.map((h) => ({
    weekday: h.weekday,
    is_closed: h.isClosed,
  }));

/** The one-off holiday of the date, else the yearly one. */
export function findHoliday<T extends CalendarHoliday>(
  isoDate: string,
  holidays: readonly T[],
): T | undefined {
  const { year, month, day } = parseLocalDate(isoDate);
  const oneOff = holidays.find(
    (h) =>
      !h.repeats_annually &&
      h.observed_on.toISOString().slice(0, 10) === isoDate,
  );
  if (oneOff) return oneOff;
  return holidays.find((h) => {
    if (!h.repeats_annually) return false;
    const obsMonth = h.observed_on.getUTCMonth() + 1;
    const obsDay = h.observed_on.getUTCDate();
    if (obsMonth === 2 && obsDay === 29 && !isLeapYear(year)) return false;
    return obsMonth === month && obsDay === day;
  });
}

/** True when a holiday is dated in the year or repeats annually. */
export function hasHolidayInYear(
  year: number,
  holidays: readonly CalendarHoliday[],
): boolean {
  return holidays.some(
    (h) => h.repeats_annually || h.observed_on.getUTCFullYear() === year,
  );
}

/** True when the shop is closed all day (closed weekday or closed holiday). */
export function isShopFullyClosed(
  isoDate: string,
  calendar: WorkingDayCalendar,
): boolean {
  const holiday = findHoliday(isoDate, calendar.holidays);
  if (holiday) return holiday.is_closed;
  const { year, month, day } = parseLocalDate(isoDate);
  const hours =
    calendar.openingHours.length > 0
      ? calendar.openingHours
      : DEFAULT_CALENDAR_HOURS;
  const weekday = isoWeekdayFromUtcDate(year, month, day);
  return hours.find((h) => h.weekday === weekday)?.is_closed ?? true;
}

export function isWorkingDay(
  isoDate: string,
  calendar: WorkingDayCalendar,
): boolean {
  return !isShopFullyClosed(isoDate, calendar);
}

/**
 * Date `n` working days after `fromIsoDate`, or `null` when no working day is
 * found within {@link MAX_WORKING_DAY_SCAN_DAYS} calendar days.
 */
export function addWorkingDays(
  fromIsoDate: string,
  n: number,
  calendar: WorkingDayCalendar,
): string | null {
  let current = fromIsoDate;
  let remaining = n;
  for (let step = 0; step < MAX_WORKING_DAY_SCAN_DAYS; step += 1) {
    current = addIsoDays(current, 1);
    if (isWorkingDay(current, calendar)) {
      remaining -= 1;
      if (remaining <= 0) return current;
    }
  }
  return null;
}

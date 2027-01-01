/**
 * Parse a date string as local date, not UTC.
 * 
 * ISO date strings like "2026-03-07" are treated as UTC by new Date(),
 * causing one-day drift in negative timezones. This function detects
 * date-only strings and constructs a local Date instead.
 * 
 * @param dateString - ISO date string (YYYY-MM-DD) or full datetime
 * @returns Date object representing the intended calendar day in local timezone,
 *          or null if invalid/empty
 */
export function parseLocalDate(dateString?: string | null): Date | null {
  if (!dateString) return null;

  // Trim and validate
  const trimmed = dateString.trim();
  if (!trimmed) return null;

  // Detect date-only format (YYYY-MM-DD without time)
  const dateOnlyRegex = /^\d{4}-\d{2}-\d{2}$/;
  if (dateOnlyRegex.test(trimmed)) {
    // Parse as local date to avoid UTC interpretation
    const [year, month, day] = trimmed.split('-').map(Number);
    if (Number.isNaN(year) || Number.isNaN(month) || Number.isNaN(day)) {
      return null;
    }
    return new Date(year, month - 1, day); // month is 0-indexed
  }

  // Fall back to standard parsing for full datetime strings
  const date = new Date(trimmed);
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * True when `sinceMs` and `nowMs` fall on different UTC days. The API derives date-driven results (the Pickerl due
 * status and window) from the current UTC day, so data fetched on an earlier day is out of date.
 */
export function hasUtcDayChanged(sinceMs: number, nowMs: number = Date.now()): boolean {
  return new Date(sinceMs).toISOString().slice(0, 10) !== new Date(nowMs).toISOString().slice(0, 10)
}

/** Today as a `YYYY-MM-DD` value for date field bounds (browser-local calendar day). */
export function todayInputValue(now: Date = new Date()): string {
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const day = String(now.getDate()).padStart(2, '0')
  return `${now.getFullYear()}-${month}-${day}`
}

/** Default year-to-date range (`YYYY-01-01` to today) from one browser-local calendar day. */
export function yearToDateInputRange(now: Date = new Date()): { from: string; to: string } {
  return { from: `${now.getFullYear()}-01-01`, to: todayInputValue(now) }
}

/** The next calendar day, both as `yyyy-MM-dd`. */
export function dayAfter(day: string): string {
  const date = new Date(`${day}T00:00:00.000Z`)
  date.setUTCDate(date.getUTCDate() + 1)
  return date.toISOString().slice(0, 10)
}

/** True when a `YYYY-MM-DD` value lies before the `YYYY-MM-DD` minimum (both empty-safe). */
export function isBeforeDateInput(value: string, min: string | undefined): boolean {
  return value !== '' && Boolean(min) && value < (min as string)
}

/**
 * True when a `YYYY-MM-DD` value lies after the browser-local today. `max` only limits the picker, so typed
 * values need this check. The API validates against the site time zone and stays authoritative (it can differ
 * by one day near midnight).
 */
export function isFutureDateInput(value: string, now: Date = new Date()): boolean {
  return isAfterDateInput(value, todayInputValue(now))
}

/** True when a `YYYY-MM-DD` value lies after the `YYYY-MM-DD` maximum (empty-safe). */
export function isAfterDateInput(value: string, max: string): boolean {
  return value !== '' && value > max
}

/**
 * Latest selectable `YYYY-MM-DD` for a date that must not lie in the future: the browser-local today, or
 * `notFutureDate` when that is later. Pass a day the API already fixed in the site time zone (such as the invoice
 * date): when the browser time zone lags behind the site (e.g. UTC browser, Europe/Vienna site, 23:00-24:00 UTC)
 * that day is still "tomorrow" for the browser, but it is not in the future for the API.
 */
export function latestNotFutureDateInput(notFutureDate: string | undefined, now: Date = new Date()): string {
  const today = todayInputValue(now)
  return notFutureDate && notFutureDate > today ? notFutureDate : today
}

/** True for a real `YYYY-MM-DD` calendar day (2026-02-30 is not one); the API rejects the same values with 400. */
export function isCalendarDateInput(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const [year, month, day] = value.split('-').map(Number)
  const date = new Date(Date.UTC(year, month - 1, day))
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
}

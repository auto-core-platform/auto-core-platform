/** Minutes since midnight of `now` in the given IANA time zone. */
export function minutesOfDayInZone(now: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const hour = Number(parts.find((part) => part.type === 'hour')?.value ?? 0);
  const minute = Number(
    parts.find((part) => part.type === 'minute')?.value ?? 0,
  );
  return (hour % 24) * 60 + minute;
}

/**
 * Whether `now` falls in the quiet hours [start, end) of the zone. An overnight window (start after end, for
 * example 22:00 to 06:00) wraps past midnight. No window, or a window with equal ends, is never quiet.
 */
export function isInQuietHours(
  now: Date,
  timeZone: string,
  startMin: number | null,
  endMin: number | null,
): boolean {
  if (startMin === null || endMin === null || startMin === endMin) {
    return false;
  }
  const minute = minutesOfDayInZone(now, timeZone);
  if (startMin < endMin) {
    return minute >= startMin && minute < endMin;
  }
  return minute >= startMin || minute < endMin;
}

const MINUTE_MS = 60_000;
const DAY_MINUTES = 24 * 60;

/** The instant the running quiet hours end: the next time the zone's clock shows `endMin`. Only call while quiet. */
export function quietHoursEnd(
  now: Date,
  timeZone: string,
  endMin: number,
): Date {
  const minuteStart = now.getTime() - (now.getTime() % MINUTE_MS);
  const ahead =
    (endMin - minutesOfDayInZone(now, timeZone) + DAY_MINUTES) % DAY_MINUTES;
  const end = minuteStart + ahead * MINUTE_MS;
  // A daylight saving change on the way moves the wall clock; take that difference back out.
  const shown = minutesOfDayInZone(new Date(end), timeZone);
  const drift =
    ((shown - endMin + DAY_MINUTES * 1.5) % DAY_MINUTES) - DAY_MINUTES / 2;
  const corrected = end - drift * MINUTE_MS;
  return new Date(corrected > now.getTime() ? corrected : end);
}

import { effectiveHours } from '../workshop/workshop-planner.hours.js';
import {
  addIsoDays,
  formatLocalDate,
  parseHhMm,
  parseLocalDate,
  zonedWallClockToUtc,
} from '../workshop/workshop-planner.time.js';

const HOUR_MS = 3_600_000;

/** Time staff get after the shop opens to decide on a hold that would have ended while it was closed. */
const GRACE_AFTER_OPENING_MS = 2 * HOUR_MS;

type HoldCalendar = {
  timeZone: string;
  holidays: Parameters<typeof effectiveHours>[1];
  openingHours: Parameters<typeof effectiveHours>[2];
};

/**
 * End of a verified hold (AUT-3805): `now` plus the site's hold time. An end outside the opening hours moves to two
 * hours after the next opening; closed weekdays and holidays of the site count. Never later than the slot start.
 */
export function holdExpiry(
  input: HoldCalendar & { now: Date; ttlHours: number; slotStart: Date },
): Date {
  const { now, ttlHours, slotStart, ...calendar } = input;
  const end = new Date(now.getTime() + ttlHours * HOUR_MS);
  if (end >= slotStart) {
    return slotStart;
  }
  // The slot lies on an open day, so the scan ends on its date at the latest.
  const lastDate = formatLocalDate(slotStart, calendar.timeZone);
  for (
    let date = formatLocalDate(end, calendar.timeZone);
    date <= lastDate;
    date = addIsoDays(date, 1)
  ) {
    const open = openWindow(date, calendar);
    if (open && end <= open.to) {
      const moved =
        end >= open.from
          ? end
          : new Date(open.from.getTime() + GRACE_AFTER_OPENING_MS);
      return moved < slotStart ? moved : slotStart;
    }
  }
  return slotStart;
}

/** The opening and closing instant of one local date; null on a closed day. */
function openWindow(
  isoDate: string,
  { timeZone, holidays, openingHours }: HoldCalendar,
): { from: Date; to: Date } | null {
  const hours = effectiveHours(isoDate, holidays, openingHours);
  if (hours.isClosed || !hours.openTime || !hours.closeTime) {
    return null;
  }
  const { year, month, day } = parseLocalDate(isoDate);
  const at = (value: string) => {
    const { hour, minute } = parseHhMm(value);
    return zonedWallClockToUtc(timeZone, year, month, day, hour, minute);
  };
  return { from: at(hours.openTime), to: at(hours.closeTime) };
}

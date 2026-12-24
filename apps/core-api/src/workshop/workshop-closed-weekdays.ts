import {
  NO_HOLIDAY_CHANGE,
  type HolidayChangeResult,
  type WorkshopHolidayChangeHooks,
} from './workshop-holiday-change-hooks.js';

type ClosedWeekday = { weekday: number; is_closed: boolean };

function todayInZone(timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

/**
 * Re-charges current and future vacation when a weekday became a rest day or
 * stopped being one (AUT-3434). Past bookings stay as booked.
 */
export async function recalcChangedClosedWeekdays(
  hooks: WorkshopHolidayChangeHooks,
  timeZone: string,
  before: ClosedWeekday[],
  after: ClosedWeekday[],
): Promise<HolidayChangeResult> {
  const previous = new Map(before.map((day) => [day.weekday, day.is_closed]));
  const changed = after.some(
    (day) => previous.get(day.weekday) !== day.is_closed,
  );
  if (!changed) {
    return { ...NO_HOLIDAY_CHANGE };
  }
  return hooks.notify(todayInZone(timeZone));
}

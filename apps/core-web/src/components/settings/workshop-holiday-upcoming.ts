import type { WorkshopHoliday } from '@/api/workshop'

/** Next date (YYYY-MM-DD) on which the holiday applies, from today on. */
function nextOccurrence(holiday: WorkshopHoliday, todayIso: string): string {
  const date = holiday.observedOn.slice(0, 10)
  if (!holiday.repeatsAnnually || date >= todayIso) return date
  const thisYear = `${todayIso.slice(0, 4)}${date.slice(4)}`
  if (thisYear >= todayIso) return thisYear
  return `${Number(todayIso.slice(0, 4)) + 1}${date.slice(4)}`
}

/**
 * Keeps holidays that still apply from today on (annually repeating ones always),
 * ordered by their next occurrence, unless past ones are requested.
 */
export function filterUpcomingHolidays(
  holidays: WorkshopHoliday[],
  todayIso: string,
  showPast: boolean,
): WorkshopHoliday[] {
  if (showPast) return holidays
  return holidays
    .filter((holiday) => holiday.repeatsAnnually || holiday.observedOn.slice(0, 10) >= todayIso)
    .map((holiday) => ({ holiday, next: nextOccurrence(holiday, todayIso) }))
    .sort((left, right) => left.next.localeCompare(right.next))
    .map(({ holiday }) => holiday)
}

import type { WorkshopHoliday } from '@/api/workshop'

/** Keeps today and later holidays unless past ones are requested. */
export function filterUpcomingHolidays(
  holidays: WorkshopHoliday[],
  todayIso: string,
  showPast: boolean,
): WorkshopHoliday[] {
  if (showPast) return holidays
  return holidays.filter((holiday) => holiday.observedOn.slice(0, 10) >= todayIso)
}

import { formatLocalDate } from './planner-time'

/** Mirrors the API tolerance: a start up to 15 minutes before now is still bookable (AUT-2062). */
const PLANNER_PAST_TOLERANCE_MS = 15 * 60 * 1000

/** True for a whole planner day (YYYY-MM-DD) that lies before today in the planner timezone. */
export function isPastPlannerDate(date: string, now: Date, timezone: string): boolean {
  return date < formatLocalDate(now, timezone)
}

/** True when a start lies before "now minus tolerance", i.e. the API would reject it. */
export function isStartInPast(startIso: string, now: Date): boolean {
  return Date.parse(startIso) < now.getTime() - PLANNER_PAST_TOLERANCE_MS
}

/** True for a day-view slot the API would reject: same rule as the drop guard, so greying and drops agree. */
export function isPastPlannerSlot(slotStart: Date, now: Date): boolean {
  return isStartInPast(slotStart.toISOString(), now)
}

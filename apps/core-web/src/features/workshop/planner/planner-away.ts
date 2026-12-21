import type { components } from '@/api/generated/openapi'
import type { PlannerBooking } from '@/api/workshop'
import { addLocalDays, localDateRangeToUtc, parseLocalDate, zonedWallClockToUtc } from './planner-time'

export type PlannerEmployeeAway = components['schemas']['PlannerEmployeeAwayDto']
export type LeaveDayPart = PlannerEmployeeAway['dayPart']

export type PlannerAwayEntry = { name: string; dayPart: LeaveDayPart }
export type PlannerAwayDay = { date: string; names: string[]; entries: PlannerAwayEntry[] }

/** One effective day part of all leaves of a day (MORNING + AFTERNOON make a full day). */
export function combineDayParts(parts: LeaveDayPart[]): LeaveDayPart {
  if (parts.includes('FULL') || (parts.includes('MORNING') && parts.includes('AFTERNOON'))) return 'FULL'
  return parts[0] ?? 'FULL'
}

/** Half-day vacation covers [dayStart, noon) for MORNING and [noon, dayEnd) for AFTERNOON. */
export function leaveWindowOnDate(
  dayPart: LeaveDayPart | undefined,
  date: string,
  dayStartMs: number,
  dayEndMs: number,
  timezone: string,
): { start: number; end: number } {
  if (!dayPart || dayPart === 'FULL') return { start: dayStartMs, end: dayEndMs }
  const { year, month, day } = parseLocalDate(date)
  const noonMs = zonedWallClockToUtc(timezone, year, month, day, 12, 0).getTime()
  return dayPart === 'MORNING' ? { start: dayStartMs, end: noonMs } : { start: noonMs, end: dayEndMs }
}

/** Away entries per visible date (distinct employees, date order); dates without absences are left out. */
export function buildAwayDays(dates: string[], employeesAway: PlannerEmployeeAway[]): PlannerAwayDay[] {
  return dates
    .map((date) => {
      const byEmployee = new Map<string, { name: string; parts: LeaveDayPart[] }>()
      for (const away of employeesAway) {
        if (away.startOn <= date && away.endOn >= date) {
          const existing = byEmployee.get(away.employeeId)
          const part: LeaveDayPart = away.dayPart ?? 'FULL'
          if (existing) existing.parts.push(part)
          else byEmployee.set(away.employeeId, { name: away.name, parts: [part] })
        }
      }
      const entries: PlannerAwayEntry[] = [...byEmployee.values()].map((item) => ({
        name: item.name,
        dayPart: combineDayParts(item.parts),
      }))
      return {
        date,
        names: entries.map((e) => e.name),
        entries,
      }
    })
    .filter((day) => day.entries.length > 0)
}

/** Key of one order on one visible date, as used by the away context. */
export function awayDayKey(orderId: string, date: string): string {
  return `${orderId}__${date}`
}

/** Order/date keys where the planned mechanic is away during the order's window on that date (AUT-2411, AUT-3083). */
export function findAffectedOrderDays(
  bookings: PlannerBooking[],
  dates: string[],
  employeesAway: PlannerEmployeeAway[],
  timezone: string,
): Set<string> {
  const affected = new Set<string>()
  for (const date of dates) {
    const awayOnDate = employeesAway.filter((away) => away.startOn <= date && away.endOn >= date)
    if (awayOnDate.length === 0) continue
    const range = localDateRangeToUtc(date, addLocalDays(date, 1), timezone)
    const from = Date.parse(range.from)
    const to = Date.parse(range.to)
    for (const booking of bookings) {
      if (!booking.mechanicId) continue
      const startMs = Date.parse(booking.scheduledStartAt)
      const endMs = Date.parse(booking.scheduledEndAt)
      const overlapsLeave = awayOnDate.some((away) => {
        if (away.employeeId !== booking.mechanicId) return false
        const win = leaveWindowOnDate(away.dayPart, date, from, to, timezone)
        return startMs < win.end && endMs > win.start
      })
      if (overlapsLeave) {
        affected.add(awayDayKey(booking.orderId, date))
      }
    }
  }
  return affected
}

/** Order ids planned for a mechanic who is away on a visible date the order touches. */
export function findAffectedOrderIds(
  bookings: PlannerBooking[],
  dates: string[],
  employeesAway: PlannerEmployeeAway[],
  timezone: string,
): Set<string> {
  const ids = new Set<string>()
  for (const key of findAffectedOrderDays(bookings, dates, employeesAway, timezone)) {
    ids.add(key.slice(0, key.lastIndexOf('__')))
  }
  return ids
}

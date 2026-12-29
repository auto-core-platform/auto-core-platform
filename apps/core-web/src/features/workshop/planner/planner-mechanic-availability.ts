import type { components } from '@/api/generated/openapi'
import { findMechanicAway } from './planner-mechanic-check'

type PlannerEmployeeAway = components['schemas']['PlannerEmployeeAwayDto']
type PlannerMechanicDay = components['schemas']['PlannerMechanicDayDto']

export type PlannerMechanicOption = {
  id: string
  name: string
  away: boolean
  orderCount: number
  /** Minutes still free on the day, as on the capacity grid; null when the server has no figure for the mechanic. */
  remainingMinutes: number | null
}

/**
 * Mechanics selectable for a booking, with the server's free minutes and order count for its day (AUT-4144). A booking
 * that began before the loaded range reads the range's first day. `away` means absent during the booking's `slot`
 * (a half-day leave only blocks its half).
 */
export function buildPlannerMechanicOptions(input: {
  mechanics: Array<{ id: string; name: string }>
  mechanicDays: PlannerMechanicDay[]
  employeesAway: PlannerEmployeeAway[]
  timezone: string
  date: string
  slot: { startAt: string; endAt: string }
}): PlannerMechanicOption[] {
  const { mechanics, mechanicDays, employeesAway, timezone, date, slot } = input
  const firstDate = mechanicDays.map((row) => row.date).sort()[0]
  const loadDate = firstDate && date < firstDate ? firstDate : date

  return mechanics.map((mechanic) => {
    const load = mechanicDays.find((row) => row.mechanicId === mechanic.id && row.date === loadDate)
    return {
      id: mechanic.id,
      name: mechanic.name,
      away: findMechanicAway(employeesAway, mechanic.id, date, { ...slot, timezone }) !== null,
      orderCount: load?.orderCount ?? 0,
      remainingMinutes: load?.freeMinutes ?? null,
    }
  })
}

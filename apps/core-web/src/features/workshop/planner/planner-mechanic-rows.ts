import type { PlannerBooking } from '@/api/workshop'
import type { PlannerEmployeeAway } from './planner-away'

export const NO_MECHANIC_ROW_ID = 'none'

export type PlannerMechanicRow = { id: string; name: string | null }

type MechanicLike = { id: string; name: string }

/** "Lukas Hofer" -> "LH"; one word -> first two letters. */
export function mechanicInitials(name: string | null | undefined): string {
  const parts = (name ?? '').trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return ''
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase()
}

/** Resource mechanics first, then mechanics only seen on bookings or absences; "no mechanic" row is added by the grid. */
export function buildMechanicRows(
  mechanics: MechanicLike[],
  bookings: PlannerBooking[],
  employeesAway: PlannerEmployeeAway[],
): PlannerMechanicRow[] {
  const rows = new Map<string, PlannerMechanicRow>()
  for (const mechanic of mechanics) rows.set(mechanic.id, { id: mechanic.id, name: mechanic.name })
  for (const booking of bookings) {
    if (booking.mechanicId && !rows.has(booking.mechanicId)) {
      rows.set(booking.mechanicId, { id: booking.mechanicId, name: booking.mechanicName ?? null })
    }
  }
  for (const away of employeesAway) {
    if (!rows.has(away.employeeId)) rows.set(away.employeeId, { id: away.employeeId, name: away.name })
  }
  return [...rows.values()]
}

export function isMechanicAwayOn(mechanicId: string, date: string, employeesAway: PlannerEmployeeAway[]): boolean {
  return employeesAway.some((away) => away.employeeId === mechanicId && away.startOn <= date && away.endOn >= date)
}

/** Hours of the bookings that fall into [fromMs, toMs); bookings are expected to belong to one mechanic. */
export function plannedHours(bookings: PlannerBooking[], fromMs: number, toMs: number): number {
  const ms = bookings.reduce((sum, booking) => {
    const start = Math.max(Date.parse(booking.scheduledStartAt), fromMs)
    const end = Math.min(Date.parse(booking.scheduledEndAt), toMs)
    return sum + Math.max(0, end - start)
  }, 0)
  return Math.round((ms / 3_600_000) * 10) / 10
}

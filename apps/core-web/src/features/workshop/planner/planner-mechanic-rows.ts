import type { PlannerBooking } from '@/api/workshop'
import type { LeaveDayPart, PlannerEmployeeAway } from './planner-away'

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

/** Resource mechanics first, then mechanics only seen on bookings (absences alone never add a row: the leave list is not limited to mechanics or the site); "no mechanic" row is added by the grid. */
export function buildMechanicRows(mechanics: MechanicLike[], bookings: PlannerBooking[]): PlannerMechanicRow[] {
  const rows = new Map<string, PlannerMechanicRow>()
  for (const mechanic of mechanics) rows.set(mechanic.id, { id: mechanic.id, name: mechanic.name })
  for (const booking of bookings) {
    if (booking.mechanicId && !rows.has(booking.mechanicId)) {
      rows.set(booking.mechanicId, { id: booking.mechanicId, name: booking.mechanicName ?? null })
    }
  }
  return [...rows.values()]
}

export function mechanicAwayDayPartOn(
  mechanicId: string,
  date: string,
  employeesAway: PlannerEmployeeAway[],
): LeaveDayPart | null {
  const parts = employeesAway
    .filter((away) => away.employeeId === mechanicId && away.startOn <= date && away.endOn >= date)
    .map((away): LeaveDayPart => away.dayPart ?? 'FULL')
  if (parts.length === 0) return null
  if (parts.includes('FULL') || (parts.includes('MORNING') && parts.includes('AFTERNOON'))) return 'FULL'
  return parts[0]
}

export function isMechanicAwayOn(mechanicId: string, date: string, employeesAway: PlannerEmployeeAway[]): boolean {
  return mechanicAwayDayPartOn(mechanicId, date, employeesAway) !== null
}

/** Hours of the real bookings in [fromMs, toMs); floor occupancy has an invented time window and is not counted. */
export function plannedHours(bookings: PlannerBooking[], fromMs: number, toMs: number): number {
  const ms = bookings.reduce((sum, booking) => {
    if (booking.occupancyKind !== 'BOOKING') return sum
    const start = Math.max(Date.parse(booking.scheduledStartAt), fromMs)
    const end = Math.min(Date.parse(booking.scheduledEndAt), toMs)
    return sum + Math.max(0, end - start)
  }, 0)
  return Math.round((ms / 3_600_000) * 10) / 10
}

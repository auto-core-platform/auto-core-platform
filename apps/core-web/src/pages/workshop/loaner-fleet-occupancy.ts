import type { LoanerBooking } from '@/api/loaner-vehicles'

const DAY_MS = 86_400_000

export type LoanerOccupancy = {
  current: LoanerBooking | null
  next: LoanerBooking | null
  overdueDays: number
}

/** Whole days a handed-over loan is past its planned end (at least 1 once overdue), 0 when not overdue. */
export function overdueDaysOf(booking: LoanerBooking, now: Date): number {
  const diff = now.getTime() - new Date(booking.plannedTo).getTime()
  return diff > 0 ? Math.max(1, Math.floor(diff / DAY_MS)) : 0
}

/** Current loan (handed over) and the earliest upcoming reservation of one vehicle. */
export function occupancyOf(bookings: LoanerBooking[], vehicleId: string, now: Date): LoanerOccupancy {
  const own = bookings.filter((booking) => booking.loanerVehicleId === vehicleId)
  const current = own.find((booking) => booking.status === 'HANDED_OVER') ?? null
  const next =
    own
      .filter((booking) => booking.status === 'RESERVED' && new Date(booking.plannedTo) > now)
      .sort((a, b) => new Date(a.plannedFrom).getTime() - new Date(b.plannedFrom).getTime())[0] ?? null
  return { current, next, overdueDays: current ? overdueDaysOf(current, now) : 0 }
}

/** Overdue vehicles first (longest overdue on top); the rest keeps its order. */
export function sortOverdueFirst<T extends { overdueDays: number }>(rows: T[]): T[] {
  return rows
    .map((row, index) => ({ row, index }))
    .sort((a, b) => b.row.overdueDays - a.row.overdueDays || a.index - b.index)
    .map(({ row }) => row)
}

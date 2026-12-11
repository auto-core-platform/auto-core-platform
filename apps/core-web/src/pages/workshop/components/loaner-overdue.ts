import type { LoanerBooking } from '@/api/loaner-vehicles'

const HOUR_MS = 3_600_000
const DAY_MS = 24 * HOUR_MS

/** How long a return is overdue: whole days from 24 h on, otherwise hours (at least 1). */
export function getOverdueDuration(plannedTo: string | Date, now: Date): { unit: 'hours' | 'days'; count: number } {
  const elapsed = Math.max(0, now.getTime() - new Date(plannedTo).getTime())
  if (elapsed >= DAY_MS) return { unit: 'days', count: Math.floor(elapsed / DAY_MS) }
  return { unit: 'hours', count: Math.max(1, Math.floor(elapsed / HOUR_MS)) }
}

/** "W-ERS1UA · Polo" style label; falls back to the loaner display name. */
export function getLoanerVehicleLabel(booking: LoanerBooking): string {
  const vehicle = booking.loanerVehicle
  if (!vehicle) return ''
  const model = [vehicle.make, vehicle.model].filter(Boolean).join(' ')
  return [vehicle.plate, model || vehicle.displayName].filter(Boolean).join(' · ')
}

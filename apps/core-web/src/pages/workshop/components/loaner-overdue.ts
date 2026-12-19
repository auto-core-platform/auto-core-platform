import type { TFunction } from 'i18next'

import type { LoanerBooking } from '@/api/loaner-vehicles'

const HOUR_MS = 3_600_000
const DAY_MS = 24 * HOUR_MS

/** How long a return is overdue: whole days from 24 h on, otherwise hours (at least 1). */
export function getOverdueDuration(plannedTo: string | Date, now: Date): { unit: 'hours' | 'days'; count: number } {
  const elapsed = Math.max(0, now.getTime() - new Date(plannedTo).getTime())
  if (elapsed >= DAY_MS) return { unit: 'days', count: Math.floor(elapsed / DAY_MS) }
  return { unit: 'hours', count: Math.max(1, Math.floor(elapsed / HOUR_MS)) }
}

/** The one overdue text (table, panel, cards): hours below 24 h, whole days from 24 h on. */
export function formatOverdueDuration(t: TFunction<'workshop'>, plannedTo: string | Date, now: Date): string {
  const duration = getOverdueDuration(plannedTo, now)
  return t(`loaner.overdueFor_${duration.unit}`, { count: duration.count })
}

/** "W-ERS1UA · VW Polo" style label; falls back to the loaner display name. */
export function getLoanerVehicleLabel(booking: LoanerBooking): string {
  const loaner = booking.loanerVehicle
  if (!loaner) return ''
  const model = [loaner.vehicle?.make, loaner.vehicle?.model].filter(Boolean).join(' ')
  return [loaner.vehicle?.plate, model || loaner.displayName].filter(Boolean).join(' · ')
}

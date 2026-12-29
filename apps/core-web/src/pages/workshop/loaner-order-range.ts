import { loanerStartForOrder, pickupDueForOrder, type LoanerOrderSchedule } from '@/features/workshop/loaner-pickup'
import { toLocalDateTimeInput } from './loaner-datetime'

const DAY_MS = 24 * 60 * 60 * 1000

export type { LoanerOrderSchedule }

/**
 * Loaner period of a work order: the appointment up to the promised pickup, else up to the planned completion.
 * A start in the past becomes now; without a usable end the period lasts until the next day.
 */
export function loanerPeriodForOrder(order: LoanerOrderSchedule, now: Date): { from: Date; to: Date } {
  const from = loanerStartForOrder(order, now)
  return { from, to: pickupDueForOrder(order, now) ?? new Date(from.getTime() + DAY_MS) }
}

/** The same period as `datetime-local` values. */
export function loanerRangeForOrder(order: LoanerOrderSchedule, now: Date = new Date()) {
  const { from, to } = loanerPeriodForOrder(order, now)
  return { from: toLocalDateTimeInput(from.toISOString()), to: toLocalDateTimeInput(to.toISOString()) }
}

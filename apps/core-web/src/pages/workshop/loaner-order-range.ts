import type { WorkshopOrder } from '@/api/types'
import { toLocalDateTimeInput } from './loaner-datetime'

const DAY_MS = 24 * 60 * 60 * 1000

export type LoanerOrderSchedule = Pick<WorkshopOrder, 'scheduledStartAt' | 'scheduled_start_at' | 'scheduledEndAt' | 'scheduled_end_at'> & {
  pickup_promised_at?: unknown
}

function parse(iso: string | null | undefined): Date | null {
  if (!iso) return null
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? null : date
}

/**
 * Loaner period of a work order: the appointment up to the promised pickup, else up to the planned completion.
 * A start in the past becomes now; without a usable end the period lasts until the next day.
 */
export function loanerPeriodForOrder(order: LoanerOrderSchedule, now: Date): { from: Date; to: Date } {
  const start = parse(order.scheduledStartAt ?? order.scheduled_start_at)
  const from = start && start > now ? start : now
  const ends = [order.pickup_promised_at, order.scheduledEndAt ?? order.scheduled_end_at]
  const end = ends.map((iso) => parse(typeof iso === 'string' ? iso : null)).find((date) => date && date > from)
  return { from, to: end ?? new Date(from.getTime() + DAY_MS) }
}

/** The same period as `datetime-local` values. */
export function loanerRangeForOrder(order: LoanerOrderSchedule, now: Date = new Date()) {
  const { from, to } = loanerPeriodForOrder(order, now)
  return { from: toLocalDateTimeInput(from.toISOString()), to: toLocalDateTimeInput(to.toISOString()) }
}

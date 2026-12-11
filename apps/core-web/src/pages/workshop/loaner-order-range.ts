import type { WorkshopOrder } from '@/api/types'
import { toLocalDateTimeInput } from './loaner-datetime'

const DAY_MS = 24 * 60 * 60 * 1000

type OrderSchedule = Pick<WorkshopOrder, 'scheduledStartAt' | 'scheduled_start_at' | 'scheduledEndAt' | 'scheduled_end_at'>

function parse(iso: string | null | undefined): Date | null {
  if (!iso) return null
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? null : date
}

/**
 * Loaner period of a work order as `datetime-local` values: the appointment up to the planned completion.
 * A start in the past becomes now; without a usable schedule the period is now until the next day.
 */
export function loanerRangeForOrder(order: OrderSchedule, now: Date = new Date()) {
  const start = parse(order.scheduledStartAt ?? order.scheduled_start_at)
  const end = parse(order.scheduledEndAt ?? order.scheduled_end_at)
  const from = start && start > now ? start : now
  const to = end && end > from ? end : new Date(from.getTime() + DAY_MS)
  return { from: toLocalDateTimeInput(from.toISOString()), to: toLocalDateTimeInput(to.toISOString()) }
}

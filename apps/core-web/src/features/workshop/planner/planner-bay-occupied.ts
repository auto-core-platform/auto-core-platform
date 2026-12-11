import type { TFunction } from 'i18next'
import type { PlannerBooking } from '@/api/workshop'
import { getErrorBody, getErrorCode } from '@/lib/error-utils'
import { formatTimeInZone } from '@/lib/format'
import { formatDateLabel, formatLocalDate } from './planner-time'
import type { PlannerRescheduleRequest } from './planner-drag-reschedule'

const BAY_OCCUPIED = 'WORKSHOP_BAY_OCCUPIED'

/** "Mo., 7. Dez. 2026" / "08:00–10:00" of an ISO window in the planner timezone. */
function describeWindow(startIso: string, endIso: string, timezone: string) {
  const from = formatTimeInZone(startIso, timezone)
  const to = formatTimeInZone(endIso, timezone)
  if (!from || !to) return null
  return { date: formatDateLabel(formatLocalDate(new Date(startIso), timezone), timezone), range: `${from}–${to}` }
}

/** Localized reason when a scheduling call failed because another order holds the bay, else null (AUT-2065). */
export function bayOccupiedMessage(error: unknown, t: TFunction<'workshop'>, timezone: string): string | null {
  if (getErrorCode(error) !== BAY_OCCUPIED) return null
  const body = getErrorBody(error)
  const { orderNumber, startAt, endAt } = body ?? {}
  if (typeof orderNumber !== 'string' || typeof startAt !== 'string' || typeof endAt !== 'string') return null
  const window = describeWindow(startAt, endAt, timezone)
  return window ? t('planner.page.bayOccupied', { orderNumber, ...window }) : null
}

/** Number of the order that already occupies the bay in the dragged window, else null. */
export function plannerDragBlocker(
  bookings: PlannerBooking[],
  request: PlannerRescheduleRequest,
): string | null {
  const start = Date.parse(request.startIso)
  const end = start + request.durationMs
  const blocker = bookings.find(
    (row) =>
      row.orderId !== request.orderId &&
      row.bayId === request.bayId &&
      Date.parse(row.scheduledStartAt) < end &&
      Date.parse(row.scheduledEndAt) > start,
  )
  return blocker?.orderNumber ?? null
}

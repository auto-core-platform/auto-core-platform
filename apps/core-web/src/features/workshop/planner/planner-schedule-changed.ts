import type { TFunction } from 'i18next'
import { getErrorBody, getErrorCode } from '@/lib/error-utils'
import { formatDateLabel, formatLocalDateInZone, formatTimeInZone } from '@/lib/format'
import type { PlannerBooking } from '@/api/workshop'
import { storedWindow } from '@/components/workshop/planner/planner-extend'

/** An appointment as the planner showed it; a null start and end mean no planned window. */
export type SeenSlot = { bayId: string; startIso: string | null; endIso: string | null }

export function seenSlot(booking: PlannerBooking): SeenSlot {
  // The card window of an unscheduled order on the floor is synthetic: nothing is stored.
  if (booking.occupancyKind === 'UNSCHEDULED_ON_FLOOR') {
    return { bayId: booking.bayId, startIso: null, endIso: null }
  }
  return { bayId: booking.bayId, ...storedWindow(booking) }
}

export function expectedSlotPayload(slot: SeenSlot | undefined) {
  if (!slot) return {}
  return {
    expectedBayId: slot.bayId,
    expectedScheduledStartAt: slot.startIso,
    expectedScheduledEndAt: slot.endIso,
  }
}

/** "Bay, date from–to" of a slot on the planner's clock. */
export function slotLabel(
  slot: { bayId: string; startIso: string; endIso: string },
  context: { bays?: Array<{ id: string; name: string }>; plannerTimezone: string },
): string {
  const start = new Date(slot.startIso)
  const date = formatDateLabel(formatLocalDateInZone(start, context.plannerTimezone), context.plannerTimezone)
  const startTime = formatTimeInZone(slot.startIso, context.plannerTimezone)
  const endTime = formatTimeInZone(slot.endIso, context.plannerTimezone)
  const endDay = formatLocalDateInZone(new Date(slot.endIso), context.plannerTimezone)
  // An end on a later day (AUT-2410) names that day, so the toast does not read like an unchanged booking.
  const range =
    endDay === formatLocalDateInZone(start, context.plannerTimezone)
      ? `${startTime}–${endTime}`
      : `${startTime} – ${formatDateLabel(endDay, context.plannerTimezone)} ${endTime}`
  const bay = context.bays?.find((row) => row.id === slot.bayId)?.name
  return bay ? `${bay}, ${date} ${range}` : `${date} ${range}`
}

/**
 * "Meanwhile moved to …" when the appointment was changed by someone else, else null. `label` names the current
 * slot; an order that lost its bay or window has none to name.
 */
export function scheduleChangedMessage(
  error: unknown,
  t: TFunction<'workshop'>,
  label: (slot: { bayId: string; startIso: string; endIso: string }) => string,
): string | null {
  if (getErrorCode(error) !== 'WORKSHOP_SCHEDULE_CHANGED') return null
  const { bayId, startAt, endAt } = getErrorBody(error) ?? {}
  if (typeof bayId !== 'string' || typeof startAt !== 'string' || typeof endAt !== 'string') {
    return t('planner.page.scheduleRemoved')
  }
  return t('planner.page.scheduleChanged', { target: label({ bayId, startIso: startAt, endIso: endAt }) })
}

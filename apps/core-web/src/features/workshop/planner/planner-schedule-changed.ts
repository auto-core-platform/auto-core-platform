import type { TFunction } from 'i18next'
import { getErrorBody, getErrorCode } from '@/lib/error-utils'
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

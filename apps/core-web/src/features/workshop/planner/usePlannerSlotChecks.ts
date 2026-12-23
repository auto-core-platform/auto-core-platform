import { useMemo } from 'react'
import type { components } from '@/api/generated/openapi'
import type { PlannerBooking } from '@/api/workshop'
import { outsideOpeningHours } from '@/features/workshop/planner/planner-hours'
import { formatLocalDate } from '@/features/workshop/planner/planner-time'
import { findMechanicAway, findMechanicOverlap } from '@/features/workshop/planner/planner-mechanic-check'
import { findOverlappingBooking } from '@/features/workshop/planner/usePlannerScheduledOrder'

type WorkshopOpeningHour = components['schemas']['WorkshopOpeningHourDto']
type PlannerHoliday = components['schemas']['PlannerHolidayDto']
type PlannerEmployeeAway = components['schemas']['PlannerEmployeeAwayDto']

type SlotCheckInput = {
  bookings: PlannerBooking[]
  employeesAway: PlannerEmployeeAway[]
  openings: WorkshopOpeningHour[]
  holidays: PlannerHoliday[]
  timezone: string
  bayId: string
  mechanicId: string | null
  startAt: string
  endAt: string
  /** The order being scheduled: its own booking is no collision. */
  ignoreOrderId?: string
}

/** Warnings and the collision block for the chosen bay, mechanic and window of the create sheet. */
export function usePlannerSlotChecks({
  bookings,
  employeesAway,
  openings,
  holidays,
  timezone,
  bayId,
  mechanicId,
  startAt,
  endAt,
  ignoreOrderId,
}: SlotCheckInput) {
  const startDate = startAt ? formatLocalDate(new Date(startAt), timezone) : null

  const selectedMechanicAway = useMemo(
    () => findMechanicAway(employeesAway, mechanicId, startDate, { startAt, endAt, timezone }),
    [employeesAway, mechanicId, startDate, startAt, endAt, timezone],
  )

  const bayCollision = useMemo(
    () =>
      bayId && startAt && endAt
        ? findOverlappingBooking(bookings, { startAt, endAt, ignoreOrderId }, (b) => b.bayId === bayId)
        : null,
    [bayId, startAt, endAt, bookings, ignoreOrderId],
  )

  const mechanicOverlap = useMemo(
    () => findMechanicOverlap(bookings, mechanicId, { startAt, endAt, ignoreOrderId }),
    [mechanicId, startAt, endAt, bookings, ignoreOrderId],
  )

  const outsideHours =
    Boolean(startAt && endAt) &&
    outsideOpeningHours(new Date(startAt), new Date(endAt), openings, holidays, timezone) !== null

  return { selectedMechanicAway, bayCollision, mechanicOverlap, outsideHours }
}

export type PlannerSubmitReason = 'vehicle' | 'noCustomer' | 'bay' | 'window' | 'checking' | 'collision'

/**
 * Why the create sheet cannot submit yet (first user-fixable reason), or null when it can: it needs a vehicle with a
 * customer (or an order to schedule), a bay, a valid window and no bay collision.
 */
export function plannerSubmitReason(input: {
  /** The order to schedule, or else the vehicle picked in the search. */
  orderId?: string
  vehicleSelected: boolean
  customerId?: string
  bayId: string
  startAt: string
  endAt: string
  bayCollision: string | null
  /** Occupancy of the chosen dates is still loading. */
  checking?: boolean
}): PlannerSubmitReason | null {
  const { orderId, vehicleSelected, customerId, bayId, startAt, endAt, bayCollision } = input
  if (!orderId && !vehicleSelected) return 'vehicle'
  if (!orderId && !customerId) return 'noCustomer'
  if (!bayId) return 'bay'
  if (!startAt || !endAt || new Date(endAt) <= new Date(startAt)) return 'window'
  if (input.checking) return 'checking'
  return bayCollision ? 'collision' : null
}

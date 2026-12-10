import { useMemo } from 'react'
import type { components } from '@/api/generated/openapi'
import type { PlannerBooking } from '@/api/workshop'
import { getEffectiveHours, isOutsideEffectiveHours } from '@/features/workshop/planner/planner-hours'
import { formatLocalDate } from '@/features/workshop/planner/planner-time'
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
  const effectiveHours = startDate ? getEffectiveHours(startDate, openings, holidays) : null

  const selectedMechanicAway = useMemo(() => {
    if (!mechanicId || !startDate) return null
    return (
      employeesAway.find(
        (away) => away.employeeId === mechanicId && away.startOn <= startDate && away.endOn >= startDate,
      ) ?? null
    )
  }, [employeesAway, mechanicId, startDate])

  const bayCollision = useMemo(
    () =>
      bayId && startAt && endAt
        ? findOverlappingBooking(bookings, { startAt, endAt, ignoreOrderId }, (b) => b.bayId === bayId)
        : null,
    [bayId, startAt, endAt, bookings, ignoreOrderId],
  )

  const mechanicOverlap = useMemo(
    () =>
      mechanicId && startAt && endAt
        ? findOverlappingBooking(bookings, { startAt, endAt, ignoreOrderId }, (b) => b.mechanicId === mechanicId)
        : null,
    [mechanicId, startAt, endAt, bookings, ignoreOrderId],
  )

  const outsideHours = Boolean(
    startAt &&
      endAt &&
      startDate &&
      effectiveHours &&
      isOutsideEffectiveHours(new Date(startAt), new Date(endAt), effectiveHours, timezone, startDate),
  )

  return { selectedMechanicAway, bayCollision, mechanicOverlap, outsideHours }
}

/** The create sheet may submit with a vehicle (or an order to schedule), a bay, a valid window and no bay collision. */
export function canSubmitPlannerSheet(input: {
  /** The order to schedule, or else the customer of the picked vehicle. */
  orderId?: string
  customerId?: string
  bayId: string
  startAt: string
  endAt: string
  bayCollision: string | null
  pending: boolean
}): boolean {
  const { orderId, customerId, bayId, startAt, endAt, bayCollision, pending } = input
  const windowValid = Boolean(startAt && endAt) && new Date(endAt) > new Date(startAt)
  const hasTarget = Boolean(orderId ?? customerId)
  return hasTarget && Boolean(bayId) && windowValid && !bayCollision && !pending
}

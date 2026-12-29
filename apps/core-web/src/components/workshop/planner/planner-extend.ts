import { createContext } from 'react'
import type { PlannerBooking } from '@/api/workshop'

/** Moves the end of a booking; the server checks bay conflicts and rejects shorter windows for running orders. */
export type PlannerExtendHandler = (booking: PlannerBooking, endIso: string) => void

export const PlannerExtendContext = createContext<PlannerExtendHandler | undefined>(undefined)

/** Prolongs a window by whole minutes. */
export function extendEndByMinutes(endIso: string, minutes: number): string {
  return new Date(new Date(endIso).getTime() + minutes * 60_000).toISOString()
}

/** Statuses whose end can be moved from the planner card. */
export const EXTENDABLE_STATUSES = ['SCHEDULED', 'INTAKE', 'IN_PROGRESS']

/** Whether a day card carries the extend trigger (its 44px corner is kept free of card text). */
export function hasExtendTrigger(booking: Pick<PlannerBooking, 'occupancyKind' | 'status'>): boolean {
  return booking.occupancyKind !== 'UNSCHEDULED_ON_FLOOR' && EXTENDABLE_STATUSES.includes(booking.status)
}

/**
 * Where an extension starts: the planned end of a booking. An overdue order on the floor carries the closing time
 * as its card end, so it starts from now (its planned end has passed) instead.
 */
export function extendBaseIso(booking: Pick<PlannerBooking, 'occupancyKind' | 'scheduledEndAt'>, now: Date = new Date()): string {
  return booking.occupancyKind === 'OVERDUE_ON_FLOOR' ? now.toISOString() : booking.scheduledEndAt
}

/** The stored planned window of a booking: an overdue order's card window is synthetic, so its real start and end are used. */
export function storedWindow(
  booking: Pick<PlannerBooking, 'occupancyKind' | 'scheduledStartAt' | 'scheduledEndAt' | 'overdueSince' | 'plannedStartAt'>,
): { startIso: string; endIso: string } {
  if (booking.occupancyKind === 'OVERDUE_ON_FLOOR' && booking.plannedStartAt && booking.overdueSince) {
    return { startIso: booking.plannedStartAt, endIso: booking.overdueSince }
  }
  return { startIso: booking.scheduledStartAt, endIso: booking.scheduledEndAt }
}

export const DURATION_STEP_MINUTES = 30
export const MIN_DURATION_MINUTES = 30

/** A running order only gets a later end (server rule); with the car away it is planned freely again. */
export function mayShorten(booking: Pick<PlannerBooking, 'status' | 'carWithCustomer'>): boolean {
  return booking.status !== 'IN_PROGRESS' || Boolean(booking.carWithCustomer)
}

export type EndProblem = 'unchanged' | 'tooShort' | 'running'

/** Why `endIso` cannot become the booking's new end, or null when it can be sent. */
export function endProblem(booking: PlannerBooking, endIso: string, now: Date = new Date()): EndProblem | null {
  const { startIso, endIso: storedEndIso } = storedWindow(booking)
  const end = Date.parse(endIso)
  if (end === Date.parse(storedEndIso)) return 'unchanged'
  if (!mayShorten(booking) && end <= Date.parse(extendBaseIso(booking, now))) return 'running'
  return end - Date.parse(startIso) < MIN_DURATION_MINUTES * 60_000 ? 'tooShort' : null
}

/**
 * The end a right-edge drag lands on: `pointerMs` snapped to whole steps from the current end, never below the
 * minimum duration, and never earlier for a running order. Null when nothing changes.
 */
export function resizedEndIso(booking: PlannerBooking, pointerMs: number): string | null {
  const { startIso, endIso } = storedWindow(booking)
  const end = Date.parse(endIso)
  const step = DURATION_STEP_MINUTES * 60_000
  const lowest = mayShorten(booking)
    ? Math.min(0, Math.ceil((Date.parse(startIso) + MIN_DURATION_MINUTES * 60_000 - end) / step))
    : 0
  const steps = Math.max(lowest, Math.round((pointerMs - end) / step))
  return steps === 0 ? null : new Date(end + steps * step).toISOString()
}

/** The promised pickup to warn about: the end changed (same start) and now lies after it. */
export function missedPickup(
  pickupPromisedAt: string | undefined,
  previous: { startIso: string; endIso: string },
  next: { startIso: string; endIso: string },
): string | null {
  if (!pickupPromisedAt) return null
  if (Date.parse(previous.startIso) !== Date.parse(next.startIso)) return null
  if (Date.parse(previous.endIso) === Date.parse(next.endIso)) return null
  return Date.parse(next.endIso) > Date.parse(pickupPromisedAt) ? pickupPromisedAt : null
}

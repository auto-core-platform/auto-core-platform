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

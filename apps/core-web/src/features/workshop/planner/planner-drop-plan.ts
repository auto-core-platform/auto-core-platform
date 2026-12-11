import type { PlannerBooking } from '@/api/workshop'
import type { components } from '@/api/generated/openapi'
import {
  isPlannerRescheduleNoOp,
  plannerClosedWeekDropDate,
  resolvePlannerDragReschedule,
  type PlannerRescheduleRequest,
} from './planner-drag-reschedule'
import { outsideOpeningHours, type OutsideHoursInfo } from './planner-hours'

export type PlannerDropOutcome =
  | { kind: 'none' }
  | { kind: 'closedDay'; date: string }
  | { kind: 'outsideHours'; pending: { request: PlannerRescheduleRequest; startAt: Date; endAt: Date; hours: OutsideHoursInfo } }
  | { kind: 'move'; request: PlannerRescheduleRequest }

/** What a drop on `overId` should do: warn (closed day), ask first (outside hours), move, or nothing. */
export function planPlannerDrop(params: {
  booking: PlannerBooking | undefined
  overId: string
  openings: components['schemas']['WorkshopOpeningHourDto'][]
  holidays: components['schemas']['PlannerHolidayDto'][]
  timezone: string
}): PlannerDropOutcome {
  const { booking, overId, openings, holidays, timezone } = params
  if (!booking) return { kind: 'none' }
  const closedDate = plannerClosedWeekDropDate(overId, openings, holidays)
  if (closedDate) return { kind: 'closedDay', date: closedDate }
  const request = resolvePlannerDragReschedule(booking, overId, openings, holidays, timezone)
  if (!request || isPlannerRescheduleNoOp(booking, request)) return { kind: 'none' }
  const startAt = new Date(request.startIso)
  const endAt = new Date(startAt.getTime() + request.durationMs)
  const hours = outsideOpeningHours(startAt, endAt, openings, holidays, timezone)
  return hours ? { kind: 'outsideHours', pending: { request, startAt, endAt, hours } } : { kind: 'move', request }
}

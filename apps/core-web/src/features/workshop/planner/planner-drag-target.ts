import type { PlannerBooking } from '@/api/workshop'
import { formatTimeInZone } from '@/lib/format'
import type { components } from '@/api/generated/openapi'
import { resolvePlannerDragReschedule } from './planner-drag-reschedule'

type WorkshopOpeningHour = components['schemas']['WorkshopOpeningHourDto']
type PlannerHoliday = components['schemas']['PlannerHolidayDto']

interface PlannerDragTargetParams {
  booking: PlannerBooking | undefined
  overId: string | null
  bays: Array<{ id: string; name: string }>
  openings: WorkshopOpeningHour[]
  holidays: PlannerHoliday[]
  timezone: string
}

/** The slot a booking would land on (bay name, start and "HH:mm–HH:mm" range), or null without a valid target. */
export function resolvePlannerDragTarget(params: PlannerDragTargetParams) {
  const { booking, overId, bays, openings, holidays, timezone } = params
  if (!booking || !overId) return null
  const request = resolvePlannerDragReschedule(booking, overId, openings, holidays, timezone)
  if (!request) return null
  const endIso = new Date(new Date(request.startIso).getTime() + request.durationMs).toISOString()
  return {
    request,
    bay: bays.find((row) => row.id === request.bayId)?.name,
    range: `${formatTimeInZone(request.startIso, timezone)}–${formatTimeInZone(endIso, timezone)}`,
  }
}

/** Label like "Bay 2, 15:00–19:00" for the slot a booking would land on, or null without a valid target. */
export function plannerDragTargetLabel(params: PlannerDragTargetParams): string | null {
  const target = resolvePlannerDragTarget(params)
  if (!target) return null
  return target.bay ? `${target.bay}, ${target.range}` : target.range
}

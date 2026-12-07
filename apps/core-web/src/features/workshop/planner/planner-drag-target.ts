import type { PlannerBooking } from '@/api/workshop'
import { formatTimeInZone } from '@/lib/format'
import type { components } from '@/api/generated/openapi'
import { resolvePlannerDragReschedule } from './planner-drag-reschedule'

type WorkshopOpeningHour = components['schemas']['WorkshopOpeningHourDto']
type PlannerHoliday = components['schemas']['PlannerHolidayDto']

/** Label like "Bay 2, 15:00–19:00" for the slot a booking would land on, or null without a valid target. */
export function plannerDragTargetLabel(params: {
  booking: PlannerBooking | undefined
  overId: string | null
  bays: Array<{ id: string; name: string }>
  openings: WorkshopOpeningHour[]
  holidays: PlannerHoliday[]
  timezone: string
}): string | null {
  const { booking, overId, bays, openings, holidays, timezone } = params
  if (!booking || !overId) return null
  const request = resolvePlannerDragReschedule(booking, overId, openings, holidays, timezone)
  if (!request) return null
  const endIso = new Date(new Date(request.startIso).getTime() + request.durationMs).toISOString()
  const range = `${formatTimeInZone(request.startIso, timezone)}–${formatTimeInZone(endIso, timezone)}`
  const bay = bays.find((row) => row.id === request.bayId)?.name
  return bay ? `${bay}, ${range}` : range
}

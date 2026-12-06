import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { formatDateLabel, formatTimeInZone } from '@/lib/format'
import { formatLocalDate } from './planner-time'
import type { PlannerCreatePrefill } from '@/components/workshop/planner/PlannerCreateSheet'

export const SLOT_SEARCH_DEFAULT_HOURS = 3
export const SLOT_SEARCH_MIN_HOURS = 0.25
export const SLOT_SEARCH_MAX_HOURS = 12

type SlotTimes = { startAt: string; endAt: string }

/** Whole minutes for a typed hours value ("3", "2,5"); null when empty, not a number or outside the allowed range. */
export function hoursToMinutes(input: string): number | null {
  const value = Number(input.trim().replace(',', '.'))
  if (!input.trim() || !Number.isFinite(value)) return null
  if (value < SLOT_SEARCH_MIN_HOURS || value > SLOT_SEARCH_MAX_HOURS) return null
  return Math.round(value * 60)
}

/** Day label and "08:00–11:00" range in the site timezone. */
export function formatSlotParts(slot: SlotTimes, timezone: string) {
  const day = formatDateLabel(formatLocalDate(new Date(slot.startAt), timezone), timezone)
  const start = formatTimeInZone(slot.startAt, timezone)
  const end = formatTimeInZone(slot.endAt, timezone)
  return { day, time: `${start}–${end}` }
}

/** Planner link that opens the create sheet with bay and time prefilled on the slot day. */
export function buildSlotCreateHref(slot: SlotTimes & { bayId: string }, timezone: string): string {
  const params = new URLSearchParams({
    date: formatLocalDate(new Date(slot.startAt), timezone),
    action: 'create',
    bayId: slot.bayId,
    start: slot.startAt,
    end: slot.endAt,
  })
  return `${APP_ROUTE_PATHS.workshopPlanner}?${params.toString()}`
}

/** Prefill from `?bayId&start&end`; null (blank sheet) unless all three are present and form a valid window. */
export function parseCreatePrefillParams(params: URLSearchParams): PlannerCreatePrefill | null {
  const bayId = params.get('bayId')
  const start = params.get('start')
  const end = params.get('end')
  if (!bayId || !start || !end) return null
  const startMs = new Date(start).getTime()
  const endMs = new Date(end).getTime()
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return null
  return { bayId, scheduledStartAt: new Date(startMs).toISOString(), scheduledEndAt: new Date(endMs).toISOString() }
}

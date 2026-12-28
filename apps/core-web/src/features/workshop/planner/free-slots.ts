import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { formatDateLabel, formatTimeInZone } from '@/lib/format'
import { formatLocalDate } from './planner-time'
import { parsePickerlPlanParams } from './planner-pickerl-plan'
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

/** "Mo. … 07:30" and "Di. … 08:00" for a window over several days; null when it ends on its start day. */
export function formatMultiDayParts(slot: SlotTimes, timezone: string) {
  const startDay = formatLocalDate(new Date(slot.startAt), timezone)
  const endDay = formatLocalDate(new Date(slot.endAt), timezone)
  if (startDay === endDay) return null
  const stamp = (day: string, iso: string) => `${formatDateLabel(day, timezone)} ${formatTimeInZone(iso, timezone)}`
  return { from: stamp(startDay, slot.startAt), to: stamp(endDay, slot.endAt) }
}

/** Planner link to the create sheet for a multi-day appointment entered by hand. */
export function buildMultiDayPlanHref(bayId?: string): string {
  const params = new URLSearchParams({ action: 'create', ...(bayId ? { bayId } : {}) })
  return `${APP_ROUTE_PATHS.workshopPlanner}?${params.toString()}`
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

const MAX_REASON_LENGTH = 200

/** Planner link that opens the create sheet with vehicle (and its customer) and reason prefilled; with `orderId` it schedules that order, with `noticeId` the new order gets that campaign as a task. */
export function buildPlannerCreateHref({ vehicleId, reason, orderId, noticeId }: { vehicleId: string; reason?: string; orderId?: string; noticeId?: string }): string {
  const params = new URLSearchParams({ action: 'create', vehicleId })
  if (orderId) params.set('orderId', orderId)
  if (noticeId) params.set('noticeId', noticeId)
  const trimmed = reason?.trim().slice(0, MAX_REASON_LENGTH)
  if (trimmed) params.set('reason', trimmed)
  return `${APP_ROUTE_PATHS.workshopPlanner}?${params.toString()}`
}

type SlotWindowPrefill = Pick<PlannerCreatePrefill, 'bayId' | 'scheduledStartAt' | 'scheduledEndAt' | 'suggestDate'>

/** A bay link without any time: its `date` is enough to suggest one. */
function parseBayDay(bayId: string, date: string | null): SlotWindowPrefill {
  return date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? { bayId, suggestDate: date } : { bayId }
}

function parseSlotWindow(params: URLSearchParams): SlotWindowPrefill {
  const bayId = params.get('bayId')
  const start = params.get('start')
  const end = params.get('end')
  if (!bayId) return {}
  if (!start && !end) return parseBayDay(bayId, params.get('date'))
  if (!start || !end) return { bayId }
  const startMs = new Date(start).getTime()
  const endMs = new Date(end).getTime()
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return {}
  return { bayId, scheduledStartAt: new Date(startMs).toISOString(), scheduledEndAt: new Date(endMs).toISOString() }
}

/** Prefill from `?bayId&date` (e.g. a capacity cell link: the sheet suggests the time) or `?bayId&start&end` (valid window only) plus `?vehicleId&reason`; null (blank sheet) when nothing applies. */
export function parseCreatePrefillParams(params: URLSearchParams): PlannerCreatePrefill | null {
  const vehicleId = params.get('vehicleId')?.trim()
  const reason = params.get('reason')?.trim().slice(0, MAX_REASON_LENGTH)
  const orderId = params.get('orderId')?.trim()
  const noticeId = params.get('noticeId')?.trim()
  const prefill: PlannerCreatePrefill = {
    ...parseSlotWindow(params),
    ...parsePickerlPlanParams(params),
    ...(vehicleId ? { vehicleId } : {}),
    ...(vehicleId && orderId ? { orderId } : {}),
    ...(vehicleId && noticeId ? { noticeId } : {}),
    ...(reason ? { reportedProblem: reason } : {}),
  }
  return Object.keys(prefill).length > 0 ? prefill : null
}

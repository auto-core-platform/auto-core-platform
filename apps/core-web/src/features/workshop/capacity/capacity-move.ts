import type { WorkshopCapacityBay, WorkshopCapacityCell, WorkshopCapacityOrder, WorkshopCapacityWeek } from '@/api/workshop'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { addLocalDays, formatLocalDate, localWallClockOnDate, parseLocalDate } from '@/features/workshop/planner/planner-time'
import { formatTimeInZone } from '@/lib/format'
import { formatHours } from './capacity-format'

/** `laterStartIso` is set when the order's own time is taken and the target only fits from then on. */
export type CapacityMoveBayTarget = { bayId: string; name: string; laterStartIso?: string }
export type CapacityMoveDayTarget = { date: string; laterStartIso?: string }

export type CapacityMoveOptions = {
  bays: CapacityMoveBayTarget[]
  days: CapacityMoveDayTarget[]
}

export type CapacityMoveRequest = {
  orderId: string
  bayId?: string
  /** Local day the order should start on; omitted keeps the order's own day. */
  targetDate?: string
  /** Later start offered because the order's own time is taken; the duration is kept. */
  startIso?: string
}

export type CapacitySpaceHint = { name: string; hours: string }

function isOpenWithRoom(cell: WorkshopCapacityCell | undefined): boolean {
  return !!cell && cell.capacityHours > 0 && cell.freeHours > 0
}

function cellOn(bay: WorkshopCapacityBay, date: string): WorkshopCapacityCell | undefined {
  return bay.days.find((day) => day.date === date)
}

/** Planner link for a capacity cell: the cell's day with the create sheet and its bay preselected. */
export function buildCapacityCellPlannerHref(date: string, bayId: string): string {
  const params = new URLSearchParams({ date, bayId, action: 'create' })
  return `${APP_ROUTE_PATHS.workshopPlanner}?${params.toString()}`
}

/** Other active bays with free hours on the same day, most room first. */
export function listSpaceOnSameDay(week: WorkshopCapacityWeek, bayId: string, date: string): CapacitySpaceHint[] {
  return week.bays
    .filter((bay) => bay.id !== bayId && bay.isActive !== false)
    .map((bay) => ({ bay, cell: cellOn(bay, date) }))
    .filter(({ cell }) => isOpenWithRoom(cell))
    .sort((a, b) => (b.cell?.freeHours ?? 0) - (a.cell?.freeHours ?? 0))
    .map(({ bay, cell }) => ({ name: bay.name, hours: formatHours(cell?.freeHours ?? 0) }))
}

type TimeWindow = { start: number; end: number }

/** Windows in which the API refuses other orders on this bay (AUT-3845): bookings, cars on the floor, online holds. */
function blockedWindows(bay: WorkshopCapacityBay, orderId: string): TimeWindow[] {
  return bay.days
    .flatMap((day) => day.orders)
    .flatMap((other) =>
      other.orderId !== orderId && other.blocksFrom && other.blocksUntil
        ? [{ start: Date.parse(other.blocksFrom), end: Date.parse(other.blocksUntil) }]
        : [],
    )
}

/** First free start at or after `start`, on a quarter hour once it has to move. */
function firstFreeStart(blocked: TimeWindow[], start: number, durationMs: number): number {
  let candidate = start
  for (const window of [...blocked].sort((a, b) => a.start - b.start)) {
    if (window.start < candidate + durationMs && candidate < window.end) candidate = Math.ceil(window.end / SLOT_MS) * SLOT_MS
  }
  return candidate
}

type MoveContext = {
  timezone: string
  today: string
  nowMs: number
  days: WorkshopCapacityWeek['days']
  order: { startIso: string; endIso: string }
}

/** True when a later start still lies on the wanted day, before the workshop closes. */
function startsInOpeningHours(context: MoveContext, wantedIso: string, startMs: number): boolean {
  const start = new Date(startMs)
  const date = formatLocalDate(new Date(wantedIso), context.timezone)
  if (formatLocalDate(start, context.timezone) !== date) return false
  const closeTime = context.days.find((day) => day.date === date)?.closeTime
  const time = formatTimeInZone(start.toISOString(), context.timezone)
  return !!closeTime && !!time && time < closeTime
}

/**
 * How the order fits into a target bay: at its own time (`{}`), only from a later start that day, or not at all
 * (null). `date` is the cell that must be open with room; `targetDate` shifts the order to another day.
 */
function fitInto(
  bay: WorkshopCapacityBay,
  date: string,
  orderId: string,
  targetDate: string | undefined,
  context: MoveContext,
): { laterStartIso?: string } | null {
  if (!isOpenWithRoom(cellOn(bay, date))) return null
  const wanted = planMoveSchedule(context.order, { ...context, targetDate })
  const durationMs = Date.parse(wanted.endIso) - Date.parse(wanted.startIso)
  const blocked = blockedWindows(bay, orderId)
  const wantedMs = Date.parse(wanted.startIso)
  if (firstFreeStart(blocked, wantedMs, durationMs) === wantedMs) return {}
  // A later start is a changed one, so it must not lie in the past.
  const fromMs = Math.max(wantedMs, Math.ceil(context.nowMs / SLOT_MS) * SLOT_MS)
  const startMs = firstFreeStart(blocked, fromMs, durationMs)
  return startsInOpeningHours(context, wanted.startIso, startMs) ? { laterStartIso: new Date(startMs).toISOString() } : null
}

/**
 * Targets an order of this cell can be moved to: other bays that day, other days on the same bay. Only targets the
 * API accepts are listed; where the order's own time is taken they carry the next free start (AUT-3845).
 */
export function buildMoveOptions(
  week: WorkshopCapacityWeek,
  bayId: string,
  date: string,
  order: WorkshopCapacityOrder,
  nowMs: number = Date.now(),
): CapacityMoveOptions {
  if (date < week.today || !order.scheduledStartAt || !order.scheduledEndAt) return { bays: [], days: [] }
  const context: MoveContext = {
    timezone: week.timezone,
    today: week.today,
    nowMs,
    days: week.days,
    order: { startIso: order.scheduledStartAt, endIso: order.scheduledEndAt },
  }
  // A bay move keeps the order's day, except for carried-over orders, which land on this cell's day.
  const bayDate = order.carriedOverFrom ? date : undefined
  const bays = week.bays
    .filter((bay) => bay.id !== bayId && bay.isActive !== false)
    .flatMap((bay) => {
      const fit = fitInto(bay, date, order.orderId, bayDate, context)
      return fit ? [{ bayId: bay.id, name: bay.name, ...fit }] : []
    })
  const ownBay = week.bays.find((bay) => bay.id === bayId)
  const days = (ownBay?.days ?? [])
    .filter((day) => day.date !== date && day.date >= week.today)
    .flatMap((day) => {
      const fit = ownBay && fitInto(ownBay, day.date, order.orderId, day.date, context)
      return fit ? [{ date: day.date, ...fit }] : []
    })
  return { bays, days }
}

export function dayDeltaBetween(fromDate: string, toDate: string): number {
  const from = parseLocalDate(fromDate)
  const to = parseLocalDate(toDate)
  return Math.round((Date.UTC(to.year, to.month - 1, to.day) - Date.UTC(from.year, from.month - 1, from.day)) / 86_400_000)
}

/** Whole local days from the order's own start day to `targetDate`, which may differ from the cell's day (carried-over orders). */
export function dayDeltaToDate(startIso: string, targetDate: string, timezone: string): number {
  return dayDeltaBetween(formatLocalDate(new Date(startIso), timezone), targetDate)
}

/** New start/end for a schedule shifted by whole local days; keeps the wall-clock time and the duration. */
export function shiftSchedule(
  startIso: string,
  endIso: string,
  dayDelta: number,
  timezone: string,
): { startIso: string; endIso: string } {
  const start = new Date(startIso)
  const durationMs = new Date(endIso).getTime() - start.getTime()
  if (dayDelta === 0) return { startIso: start.toISOString(), endIso: new Date(endIso).toISOString() }
  const startLocalDate = formatLocalDate(start, timezone)
  const newStart = localWallClockOnDate(start, addLocalDays(startLocalDate, dayDelta), timezone)
  return { startIso: newStart.toISOString(), endIso: new Date(newStart.getTime() + durationMs).toISOString() }
}

const SLOT_MS = 15 * 60 * 1000

/** The API refuses a changed start in the past: move such a start to the next quarter hour from now, keeping the duration. */
export function clampStartToNow(startIso: string, endIso: string, nowMs: number): { startIso: string; endIso: string } {
  const startMs = new Date(startIso).getTime()
  if (startMs >= nowMs) return { startIso, endIso }
  const durationMs = new Date(endIso).getTime() - startMs
  const newStartMs = Math.ceil(nowMs / SLOT_MS) * SLOT_MS
  return { startIso: new Date(newStartMs).toISOString(), endIso: new Date(newStartMs + durationMs).toISOString() }
}

/** A later start offered by the menu, keeping the order's duration. */
export function startingAt(current: { startIso: string; endIso: string }, startIso: string): { startIso: string; endIso: string } {
  const durationMs = Date.parse(current.endIso) - Date.parse(current.startIso)
  return { startIso, endIso: new Date(Date.parse(startIso) + durationMs).toISOString() }
}

/**
 * The schedule sent for a move: shifted to `targetDate` (if any), and a start that changed and lands on today is
 * clamped to the next quarter hour from now. An unchanged start stays as it is, even in the past.
 */
export function planMoveSchedule(
  current: { startIso: string; endIso: string },
  move: { targetDate?: string; timezone: string; today: string; nowMs: number },
): { startIso: string; endIso: string } {
  const dayDelta = move.targetDate ? dayDeltaToDate(current.startIso, move.targetDate, move.timezone) : 0
  const shifted = shiftSchedule(current.startIso, current.endIso, dayDelta, move.timezone)
  const startChanged = shifted.startIso !== new Date(current.startIso).toISOString()
  const landsOnToday = startChanged && formatLocalDate(new Date(shifted.startIso), move.timezone) === move.today
  return landsOnToday ? clampStartToNow(shifted.startIso, shifted.endIso, move.nowMs) : shifted
}

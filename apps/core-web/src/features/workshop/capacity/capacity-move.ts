import type { WorkshopCapacityBay, WorkshopCapacityCell, WorkshopCapacityOrder, WorkshopCapacityWeek } from '@/api/workshop'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { addLocalDays, formatLocalDate, localWallClockOnDate, parseLocalDate } from '@/features/workshop/planner/planner-time'
import { formatHours, isFinishedCapacityOrder } from './capacity-format'

export type CapacityMoveBayTarget = { bayId: string; name: string }
export type CapacityMoveDayTarget = { date: string }

export type CapacityMoveOptions = {
  bays: CapacityMoveBayTarget[]
  days: CapacityMoveDayTarget[]
}

export type CapacityMoveRequest = {
  orderId: string
  bayId?: string
  /** Local day the order should start on; omitted keeps the order's own day. */
  targetDate?: string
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

const HOUR_MS = 3_600_000
const DAY_MS = 24 * HOUR_MS

type TimeWindow = { start: number; end: number }

/** Approximate window of a chip on its day: start plus this day's labor hours; null when it has no start. */
function windowOf(order: WorkshopCapacityOrder): TimeWindow | null {
  if (!order.scheduledStartAt) return null
  const start = new Date(order.scheduledStartAt).getTime()
  return { start, end: start + order.plannedLaborHours * HOUR_MS }
}

function holdsWholeDay(other: WorkshopCapacityOrder, cellDate: string, today: string): boolean {
  // A multi-day order blocks its middle and last days entirely; a walk-in on the floor blocks today.
  if (other.dayCount > 1 && other.dayIndex > 1) return true
  return other.occupancyKind === 'UNSCHEDULED_ON_FLOOR' && other.status !== 'SCHEDULED' && cellDate === today
}

/**
 * True when the order, shifted by `offsetMs`, would collide with an order in the target cell: a timed order that
 * overlaps its window, the rest of the day after a multi-day order starts, or a day held whole (see holdsWholeDay).
 */
function collidesIn(
  cell: WorkshopCapacityCell | undefined,
  order: WorkshopCapacityOrder,
  offsetMs: number,
  today: string,
): boolean {
  if (!cell) return false
  const own = windowOf(order)
  return cell.orders.some((other) => {
    // A finished order blocks no time: the planner accepts a booking over it.
    if (other.orderId === order.orderId || isFinishedCapacityOrder(other)) return false
    if (holdsWholeDay(other, cell.date, today)) return true
    const window = windowOf(other)
    if (!own || !window) return false
    const otherEnd = other.dayCount > 1 ? Number.POSITIVE_INFINITY : window.end
    return window.start < own.end + offsetMs && own.start + offsetMs < otherEnd
  })
}

function isFreeFor(
  cell: WorkshopCapacityCell | undefined,
  order: WorkshopCapacityOrder,
  offsetMs: number,
  today: string,
): boolean {
  return isOpenWithRoom(cell) && !collidesIn(cell, order, offsetMs, today)
}

/**
 * Targets an order of this cell can be moved to: other bays that day, other days on the same bay. Targets with
 * room that day but an overlapping order at the order's time are left out, since the API refuses them (409).
 */
export function buildMoveOptions(
  week: WorkshopCapacityWeek,
  bayId: string,
  date: string,
  order: WorkshopCapacityOrder,
): CapacityMoveOptions {
  if (date < week.today) return { bays: [], days: [] }
  const ownBay = week.bays.find((bay) => bay.id === bayId)
  const offsetTo = (targetDate: string) =>
    order.scheduledStartAt ? dayDeltaToDate(order.scheduledStartAt, targetDate, week.timezone) * DAY_MS : 0
  // A bay move keeps the order's day, except for carried-over orders, which land on this cell's day.
  const bayOffset = order.carriedOverFrom ? offsetTo(date) : 0
  const bays = week.bays
    .filter((bay) => bay.id !== bayId && bay.isActive !== false && isFreeFor(cellOn(bay, date), order, bayOffset, week.today))
    .map((bay) => ({ bayId: bay.id, name: bay.name }))
  const days = (ownBay?.days ?? [])
    .filter((day) => day.date !== date && day.date >= week.today && isFreeFor(day, order, offsetTo(day.date), week.today))
    .map((day) => ({ date: day.date }))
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

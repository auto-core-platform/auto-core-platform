import type { WorkshopCapacityBay, WorkshopCapacityCell, WorkshopCapacityWeek } from '@/api/workshop'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { addLocalDays, formatLocalDate, localWallClockOnDate, parseLocalDate } from '@/features/workshop/planner/planner-time'
import { formatHours } from './capacity-format'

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

/** Targets an order of this cell can be moved to: other bays that day, other days with room on the same bay. */
export function buildMoveOptions(week: WorkshopCapacityWeek, bayId: string, date: string): CapacityMoveOptions {
  const ownBay = week.bays.find((bay) => bay.id === bayId)
  const bays = week.bays
    .filter((bay) => bay.id !== bayId && bay.isActive !== false && isOpenWithRoom(cellOn(bay, date)))
    .map((bay) => ({ bayId: bay.id, name: bay.name }))
  if (date < week.today) return { bays: [], days: [] }
  const days = (ownBay?.days ?? [])
    .filter((day) => day.date !== date && day.date >= week.today && isOpenWithRoom(day))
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

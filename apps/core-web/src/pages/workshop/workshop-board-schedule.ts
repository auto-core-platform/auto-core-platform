import type { BoardOrder } from '@/api/workshop'
import { DEFAULT_TIME_ZONE } from '@/lib/i18n/constants'
import { formatTimeInZone } from '@/lib/format/display'
import { formatLocalDateInZone } from '@/lib/format/timezone'
import { isNoShow } from '@/features/workshop/no-show/no-show'

type ScheduledOrder = Pick<BoardOrder, 'status' | 'scheduledStartAt' | 'scheduledEndAt'>

export type BoardScheduleDelay =
  | { kind: 'overdue'; minutes: number }
  | { kind: 'startMissed' }
  | { kind: 'noShow' }

function toMillis(value: string | null | undefined): number | null {
  if (!value) return null
  const millis = new Date(value).getTime()
  return Number.isNaN(millis) ? null : millis
}

/** Ascending, missing values last. */
function compareMillis(a: number | null, b: number | null): number {
  return (a ?? Number.MAX_SAFE_INTEGER) - (b ?? Number.MAX_SAFE_INTEGER)
}

/** Orders by planned start ascending; unplanned orders follow, by promised pickup, otherwise in their original order. */
export function sortOrdersByScheduledStart<T extends Pick<BoardOrder, 'scheduledStartAt' | 'pickupPromisedAt'>>(
  orders: T[],
): T[] {
  return orders
    .map((order, index) => {
      const start = toMillis(order.scheduledStartAt)
      return { order, index, start, promised: start === null ? toMillis(order.pickupPromisedAt) : null }
    })
    .sort((a, b) => compareMillis(a.start, b.start) || compareMillis(a.promised, b.promised) || a.index - b.index)
    .map((entry) => entry.order)
}

/** Finished or invoiced: the work is over, so the plan no longer matters. */
export function isFinishedBoardOrder(status: BoardOrder['status']): boolean {
  return status === 'COMPLETED' || status === 'INVOICED'
}

function minutesSince(value: string | null | undefined, nowMs: number): number | null {
  const millis = toMillis(value)
  if (millis === null || millis >= nowMs) return null
  return Math.max(1, Math.floor((nowMs - millis) / 60_000))
}

/** Minutes since the promised pickup passed; null while it is ahead, not set, the car is finished or never came. */
export function getBoardPromiseDelay(
  order: Pick<BoardOrder, 'status' | 'pickupPromisedAt'>,
  nowMs: number,
): number | null {
  if (order.status === 'SCHEDULED' || isFinishedBoardOrder(order.status)) return null
  return minutesSince(order.pickupPromisedAt, nowMs)
}

/** "Overdue" board filter: planned end or promised pickup has passed. */
export function isBoardOrderOverdue(order: ScheduledOrder & Pick<BoardOrder, 'pickupPromisedAt'>, nowMs: number): boolean {
  return getBoardScheduleDelay(order, nowMs)?.kind === 'overdue' || getBoardPromiseDelay(order, nowMs) !== null
}

/** A planned appointment is no work yet, so it is never overdue: its start is missed, after 30 minutes it is a no-show. */
function getAppointmentDelay(order: ScheduledOrder, nowMs: number): BoardScheduleDelay | null {
  if (isNoShow(order, nowMs)) return { kind: 'noShow' }
  const start = toMillis(order.scheduledStartAt)
  return start !== null && start < nowMs ? { kind: 'startMissed' } : null
}

/** Delay relative to `nowMs`: end passed and not done = overdue; start passed while accepted (intake) but not started = missed. Planned orders follow `getAppointmentDelay`. Finished orders are never delayed. */
export function getBoardScheduleDelay(
  order: ScheduledOrder,
  nowMs: number,
): BoardScheduleDelay | null {
  if (isFinishedBoardOrder(order.status)) return null
  if (order.status === 'SCHEDULED') return getAppointmentDelay(order, nowMs)
  const overdueMinutes = minutesSince(order.scheduledEndAt, nowMs)
  if (overdueMinutes !== null) return { kind: 'overdue', minutes: overdueMinutes }
  const start = toMillis(order.scheduledStartAt)
  if (start !== null && start < nowMs && order.status === 'INTAKE') {
    return { kind: 'startMissed' }
  }
  return null
}

/** "08:00–10:00" today, "07.12. 08:00–10:00" on other days, in Europe/Vienna. Null when unplanned. */
export function formatBoardScheduleWindow(order: ScheduledOrder, nowMs: number): string | null {
  const start = order.scheduledStartAt
  if (!start || toMillis(start) === null) return null
  const startTime = formatTimeInZone(start, DEFAULT_TIME_ZONE)
  if (!startTime) return null
  const endTime = formatTimeInZone(order.scheduledEndAt, DEFAULT_TIME_ZONE)
  const startDay = formatLocalDateInZone(new Date(start), DEFAULT_TIME_ZONE)
  const endDay = order.scheduledEndAt ? formatLocalDateInZone(new Date(order.scheduledEndAt), DEFAULT_TIME_ZONE) : startDay
  const dayPrefix = (day: string) => `${day.slice(8, 10)}.${day.slice(5, 7)}. `
  const endLabel = endTime ? (endDay === startDay ? endTime : `${dayPrefix(endDay)}${endTime}`) : null
  const range = endLabel ? `${startTime}–${endLabel}` : startTime
  if (startDay === formatLocalDateInZone(new Date(nowMs), DEFAULT_TIME_ZONE)) return range
  return `${dayPrefix(startDay)}${range}`
}

export type OverdueDuration = { unit: 'minutes' | 'hours' | 'days'; count: number }

export function splitOverdueDuration(minutes: number): OverdueDuration {
  if (minutes >= 1440) return { unit: 'days', count: Math.floor(minutes / 1440) }
  if (minutes >= 60) return { unit: 'hours', count: Math.floor(minutes / 60) }
  return { unit: 'minutes', count: minutes }
}

/** Completion stamp: "14:30" if completed today, "07.12. 14:30" otherwise (Europe/Vienna). Null if invalid. */
export function formatBoardCompletedAt(completedAt: string, nowMs: number): { day: string | null; time: string } | null {
  const time = formatTimeInZone(completedAt, DEFAULT_TIME_ZONE)
  if (!time) return null
  const day = formatLocalDateInZone(new Date(completedAt), DEFAULT_TIME_ZONE)
  if (day === formatLocalDateInZone(new Date(nowMs), DEFAULT_TIME_ZONE)) return { day: null, time }
  return { day: `${day.slice(8, 10)}.${day.slice(5, 7)}.`, time }
}

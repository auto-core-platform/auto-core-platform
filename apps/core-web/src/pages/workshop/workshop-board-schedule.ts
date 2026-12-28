import type { BoardOrder } from '@/api/workshop'
import { DEFAULT_TIME_ZONE } from '@/lib/i18n/constants'
import { formatTimeInZone } from '@/lib/format/display'
import { formatLocalDateInZone } from '@/lib/format/timezone'

type ScheduledOrder = Pick<BoardOrder, 'status' | 'scheduledStartAt' | 'scheduledEndAt'>

export type BoardScheduleDelay =
  | { kind: 'overdue'; minutes: number }
  | { kind: 'startMissed' }

function toMillis(value: string | null | undefined): number | null {
  if (!value) return null
  const millis = new Date(value).getTime()
  return Number.isNaN(millis) ? null : millis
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

/** Minutes since the promised pickup passed; null while it is ahead, not set, or the car is finished. */
export function getBoardPromiseDelay(
  order: Pick<BoardOrder, 'status' | 'pickupPromisedAt'>,
  nowMs: number,
): number | null {
  return isFinishedBoardOrder(order.status) ? null : minutesSince(order.pickupPromisedAt, nowMs)
}

/** "Late" board filter: start missed, or planned end or promised pickup has passed. */
export function isBoardOrderLate(order: ScheduledOrder & Pick<BoardOrder, 'pickupPromisedAt'>, nowMs: number): boolean {
  return getBoardScheduleDelay(order, nowMs) !== null || getBoardPromiseDelay(order, nowMs) !== null
}

/** "Due today" board filter: unfinished, with promised pickup or planned end on `day` (`YYYY-MM-DD`, Vienna). */
export function isBoardOrderDueOn(
  order: Pick<BoardOrder, 'status' | 'scheduledEndAt' | 'pickupPromisedAt'>,
  day: string,
): boolean {
  if (isFinishedBoardOrder(order.status)) return false
  return [order.pickupPromisedAt, order.scheduledEndAt].some((value) => {
    const millis = toMillis(value)
    return millis !== null && formatLocalDateInZone(new Date(millis), DEFAULT_TIME_ZONE) === day
  })
}

/** Delay relative to `nowMs`: end passed and not done = overdue; start passed while accepted (intake) but not started = missed. A planned (SCHEDULED) appointment is not accepted yet, so it is never flagged. Finished orders are never delayed. */
export function getBoardScheduleDelay(
  order: ScheduledOrder,
  nowMs: number,
): BoardScheduleDelay | null {
  if (isFinishedBoardOrder(order.status)) return null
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

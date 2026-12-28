import type { BoardOrder } from '@/api/workshop'
import { DEFAULT_TIME_ZONE } from '@/lib/i18n/constants'
import { formatLocalDateInZone } from '@/lib/format/timezone'
import { isFinishedBoardOrder } from './workshop-board-schedule'

type SortableOrder = Pick<
  BoardOrder,
  'status' | 'priority' | 'scheduledStartAt' | 'scheduledEndAt' | 'pickupPromisedAt' | 'tasks'
>

/** Task statuses of started or interrupted work, as in the mechanic queue. */
const INTERRUPTED_STATUSES: ReadonlySet<BoardOrder['tasks'][number]['status']> = new Set([
  'IN_PROGRESS',
  'WAITING_PARTS',
  'WAITING_CUSTOMER',
  'PAUSED',
])

interface OrderRank {
  /** Newest running clock of the order; `null` when nobody works on it. */
  runningSince: number | null
  /** 0 = urgent, 1 = overdue, 2 = with a date, 3 = without a date. */
  bucket: number
  /** Due day, followed by the deadline instant when it falls on that day. */
  due: string | null
  /** 0 = interrupted or started, 1 = not yet started. */
  tier: number
}

const dayOf = (iso: string) => formatLocalDateInZone(new Date(iso), DEFAULT_TIME_ZONE)

function newestRunningClock(order: SortableOrder): number | null {
  const starts = order.tasks.flatMap((task) => (task.runningSince ? [Date.parse(task.runningSince)] : []))
  return starts.length > 0 ? Math.max(...starts) : null
}

/** Due day is the earlier of the planned day and the deadline day. */
function orderDue(order: SortableOrder, nowMs: number) {
  // The promised pickup is the deadline; without one the appointment end is.
  const deadline = order.pickupPromisedAt ?? order.scheduledEndAt ?? null
  const planned = order.scheduledStartAt ? dayOf(order.scheduledStartAt) : null
  const deadlineDay = deadline ? dayOf(deadline) : null
  const day = [planned, deadlineDay].filter((d) => d !== null).sort()[0]
  if (!day) return { due: null, overdue: false }
  const overdue = deadline
    ? Date.parse(deadline) < nowMs
    : day < formatLocalDateInZone(new Date(nowMs), DEFAULT_TIME_ZONE)
  // '~' sorts behind any time: a day without a deadline comes after timed ones.
  return { due: `${day} ${day === deadlineDay ? deadline : '~'}`, overdue }
}

function orderRank(order: SortableOrder, nowMs: number): OrderRank {
  const { due, overdue } = orderDue(order, nowMs)
  // A finished car is no longer urgent or late.
  const open = !isFinishedBoardOrder(order.status)
  let bucket = due ? 2 : 3
  if (open && overdue) bucket = 1
  if (open && order.priority === 'URGENT') bucket = 0
  const tier = order.tasks.some((task) => INTERRUPTED_STATUSES.has(task.status)) ? 0 : 1
  return { runningSince: newestRunningClock(order), bucket, due, tier }
}

function compareDue(a: string | null, b: string | null): number {
  if (a === b) return 0
  if (!a) return 1
  if (!b) return -1
  return a < b ? -1 : 1
}

function compareRanks(a: OrderRank, b: OrderRank): number {
  if (a.runningSince !== null || b.runningSince !== null) {
    return (b.runningSince ?? -Infinity) - (a.runningSince ?? -Infinity)
  }
  return a.bucket - b.bucket || compareDue(a.due, b.due) || a.tier - b.tier
}

/**
 * Board columns use the order of the mechanic queue (AUT-3195, AUT-3740): running, urgent, overdue, by due date,
 * without a date; on a tie interrupted before open, then the original order.
 * Keep in step with `sortMechanicQueueItems` in core-api.
 */
export function sortBoardOrders<T extends SortableOrder>(orders: T[], nowMs: number): T[] {
  return orders
    .map((order) => ({ order, rank: orderRank(order, nowMs) }))
    .sort((a, b) => compareRanks(a.rank, b.rank))
    .map((entry) => entry.order)
}

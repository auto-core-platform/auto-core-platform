import type { BoardOrder } from '@/api/workshop'

export type WorkshopBoardLoad = {
  plannedHours: number
  /** Net working hours of the mechanic today; null when the schedule is unknown. */
  targetHours: number | null
  overloadHours: number
  isOverloaded: boolean
  /** 0..100, the filled share of the bar. */
  fillPercent: number
}

/** Today's open LABOR hours (backend share of today, same day rule as the capacity grid) against the mechanic's target hours today. */
export function computeBoardLoad(
  orders: Pick<BoardOrder, 'plannedLaborHoursOnDay'>[],
  targetHours: number | null | undefined,
): WorkshopBoardLoad {
  const plannedHours = orders.reduce((sum, order) => sum + (order.plannedLaborHoursOnDay ?? 0), 0)
  const target = targetHours ?? null
  const overloadHours = target === null ? 0 : Math.max(0, Math.round((plannedHours - target) * 100) / 100)
  const isOverloaded = overloadHours > 0
  const fillPercent = target === null ? 0 : target <= 0 ? (plannedHours > 0 ? 100 : 0) : Math.min(100, (plannedHours / target) * 100)
  return { plannedHours, targetHours: target, overloadHours, isOverloaded, fillPercent }
}

type LoadOrder = Pick<BoardOrder, 'mechanicId' | 'mechanicHoursOnDay' | 'plannedLaborHoursOnDay'>

/**
 * The open hours a mechanic owns across all orders of the board: own tasks on any order, plus the
 * tasks without a mechanic on the mechanic's orders. Feeds `computeBoardLoad` of one column.
 */
export function mechanicLoadOrders(orders: LoadOrder[], mechanicId: string): Pick<BoardOrder, 'plannedLaborHoursOnDay'>[] {
  return orders.flatMap((order) =>
    (order.mechanicHoursOnDay ?? [{ mechanicId: null, hours: order.plannedLaborHoursOnDay ?? 0 }])
      .filter((share) => (share.mechanicId ?? order.mechanicId) === mechanicId)
      .map((share) => ({ plannedLaborHoursOnDay: share.hours })),
  )
}

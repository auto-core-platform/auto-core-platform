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

/** Today's planned LABOR hours (backend share of today, same day rule as the capacity grid) against the mechanic's target hours today. */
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

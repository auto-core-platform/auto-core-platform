import type { BoardOrder } from '@/api/workshop'
import { isWaitingOnParts } from './workshop-board-model'
import { getBoardScheduleDelay } from './workshop-board-schedule'

export type WorkshopBoardFilters = {
  query: string
  partsWaiting: boolean
  overdue: boolean
}

/** Lowercase letters and digits only: "W-90UA", "w90ua" and "W 90 UA" all give "w90ua". */
export function normalizeBoardSearchText(value: string | null | undefined): string {
  return (value ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '')
}

function customerSearchTexts(order: BoardOrder): string[] {
  const customer = order.customer
  if (!customer) return []
  return [customer.companyName ?? '', `${customer.firstName} ${customer.lastName}`]
}

function matchesQuery(order: BoardOrder, query: string): boolean {
  const needle = normalizeBoardSearchText(query)
  if (!needle) return true
  return [order.vehicle.plate, order.orderNumber, ...customerSearchTexts(order)].some((text) =>
    normalizeBoardSearchText(text).includes(needle),
  )
}

export function isBoardFilterActive(filters: WorkshopBoardFilters): boolean {
  return normalizeBoardSearchText(filters.query) !== '' || filters.partsWaiting || filters.overdue
}

/** Ids of the orders that match every active filter; `null` when no filter is active (nothing is dimmed). */
export function findMatchingBoardOrderIds(
  orders: BoardOrder[],
  filters: WorkshopBoardFilters,
  nowMs: number,
): Set<string> | null {
  if (!isBoardFilterActive(filters)) return null
  return new Set(
    orders
      .filter((order) => matchesQuery(order, filters.query))
      .filter((order) => !filters.partsWaiting || isWaitingOnParts(order))
      .filter((order) => !filters.overdue || getBoardScheduleDelay(order, nowMs)?.kind === 'overdue')
      .map((order) => order.id),
  )
}

/** Card state for the board search: `undefined` = no filter active (nothing highlighted or dimmed). */
export function boardSearchMatchOf(matchingIds: ReadonlySet<string> | null, orderId: string): boolean | undefined {
  return matchingIds?.has(orderId)
}

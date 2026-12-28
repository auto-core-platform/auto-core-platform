import type { BoardOrder } from '@/api/workshop'
import { isWaitingOnCustomer, isWaitingOnParts } from './workshop-board-model'
import { isBoardOrderDueOn, isBoardOrderLate } from './workshop-board-schedule'
import { formatLocalDateInZone } from '@/lib/format/timezone'
import { DEFAULT_TIME_ZONE } from '@/lib/i18n/constants'

/** The filter buttons, in display order. */
export const BOARD_TOGGLES = ['dueToday', 'late', 'partsWaiting', 'customerWaiting'] as const

export type BoardToggle = (typeof BOARD_TOGGLES)[number]

export type WorkshopBoardFilters = Record<BoardToggle, boolean> & {
  query: string
  /** Only this mechanic's orders; `null` = all. */
  mechanicId: string | null
}

const TOGGLE_MATCHES: Record<BoardToggle, (order: BoardOrder, nowMs: number) => boolean> = {
  dueToday: (order, nowMs) => isBoardOrderDueOn(order, formatLocalDateInZone(new Date(nowMs), DEFAULT_TIME_ZONE)),
  late: isBoardOrderLate,
  partsWaiting: isWaitingOnParts,
  customerWaiting: isWaitingOnCustomer,
}

function hasToggle(filters: WorkshopBoardFilters): boolean {
  return BOARD_TOGGLES.some((toggle) => filters[toggle])
}

/** The assigned mechanic, or one who still has an open task on the order. */
function isMechanicsOrder(order: BoardOrder, mechanicId: string): boolean {
  return (
    order.mechanicId === mechanicId ||
    order.tasks.some((task) => task.status !== 'DONE' && task.mechanicId === mechanicId)
  )
}

/** Lowercase letters and digits only: "W-90UA", "w90ua" and "W 90 UA" all give "w90ua". */
export function normalizeBoardSearchText(value: string | null | undefined): string {
  return (value ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '')
}

/** The fields the board search reads: open cards and "ready for pickup" cards share them. */
type SearchableBoardOrder = Pick<BoardOrder, 'orderNumber' | 'customer'> & {
  vehicle: Pick<BoardOrder['vehicle'], 'plate'>
}

function customerSearchTexts(order: SearchableBoardOrder): string[] {
  const customer = order.customer
  if (!customer) return []
  return [customer.companyName ?? '', `${customer.firstName} ${customer.lastName}`]
}

export function matchesBoardQuery(order: SearchableBoardOrder, query: string): boolean {
  const needle = normalizeBoardSearchText(query)
  if (!needle) return true
  return [order.vehicle.plate, order.orderNumber, ...customerSearchTexts(order)].some((text) =>
    normalizeBoardSearchText(text).includes(needle),
  )
}

export function isBoardFilterActive(filters: WorkshopBoardFilters): boolean {
  return normalizeBoardSearchText(filters.query) !== '' || filters.mechanicId !== null || hasToggle(filters)
}

/** Ids of the orders that match every active filter; `null` when no filter is active (nothing is dimmed). */
export function findMatchingBoardOrderIds(
  orders: BoardOrder[],
  filters: WorkshopBoardFilters,
  nowMs: number,
): Set<string> | null {
  if (!isBoardFilterActive(filters)) return null
  const { mechanicId } = filters
  return new Set(
    orders
      .filter((order) => matchesBoardQuery(order, filters.query))
      .filter((order) => mechanicId === null || isMechanicsOrder(order, mechanicId))
      .filter((order) => BOARD_TOGGLES.every((toggle) => !filters[toggle] || TOGGLE_MATCHES[toggle](order, nowMs)))
      .map((order) => order.id),
  )
}

/** The number on each filter button: the hits with that button on, together with everything else that is set. */
export function countBoardToggleHits(
  orders: BoardOrder[],
  filters: WorkshopBoardFilters,
  nowMs: number,
): Record<BoardToggle, number> {
  const count = (toggle: BoardToggle) => findMatchingBoardOrderIds(orders, { ...filters, [toggle]: true }, nowMs)?.size ?? 0
  return {
    dueToday: count('dueToday'),
    late: count('late'),
    partsWaiting: count('partsWaiting'),
    customerWaiting: count('customerWaiting'),
  }
}

/**
 * "Ready for pickup" orders under the active filters. They are done and carry neither work state nor mechanic, so no
 * filter button and no mechanic ever matches them.
 */
export function filterCompletedBoardOrders<T extends SearchableBoardOrder>(
  orders: T[],
  filters: WorkshopBoardFilters,
): T[] {
  if (!isBoardFilterActive(filters)) return orders
  if (hasToggle(filters) || filters.mechanicId !== null) return []
  return orders.filter((order) => matchesBoardQuery(order, filters.query))
}

/** Card state for the board search: `undefined` = no filter active (nothing highlighted or dimmed). */
export function boardSearchMatchOf(matchingIds: ReadonlySet<string> | null, orderId: string): boolean | undefined {
  return matchingIds?.has(orderId)
}

import * as React from 'react'
import type { BoardCompletedOrder, BoardOrder } from '@/api/workshop'
import {
  countBoardToggleHits,
  filterCompletedBoardOrders,
  findMatchingBoardOrderIds,
  isBoardFilterActive,
  type WorkshopBoardFilters,
} from './workshop-board-search'
import type { useWorkshopBoardUrlState } from './useWorkshopBoardUrlState'
import { useNowMinute } from './useNowMinute'

/**
 * Board search result for the current URL state: the filters in effect, matching order ids (`null` = no filter), the
 * "ready for pickup" orders to show and the counts for the toolbar. Times are re-judged every minute like the card
 * badges. The mechanic filter is off in the mechanic view (its lanes show that) and for unknown mechanics.
 */
export function useWorkshopBoardMatches(
  orders: BoardOrder[],
  completedOrders: BoardCompletedOrder[],
  urlState: ReturnType<typeof useWorkshopBoardUrlState>,
  mechanics: ReadonlyMap<string, string>,
) {
  const { viewMode, query, dueToday, late, partsWaiting, customerWaiting } = urlState
  const mechanicId =
    viewMode !== 'mechanic' && urlState.mechanicId && mechanics.has(urlState.mechanicId) ? urlState.mechanicId : null
  const filters = React.useMemo<WorkshopBoardFilters>(
    () => ({ query, dueToday, late, partsWaiting, customerWaiting, mechanicId }),
    [query, dueToday, late, partsWaiting, customerWaiting, mechanicId],
  )
  const nowMs = useNowMinute()
  const matchingIds = React.useMemo(
    () => findMatchingBoardOrderIds(orders, filters, nowMs),
    [orders, filters, nowMs],
  )
  const toggleCounts = React.useMemo(() => countBoardToggleHits(orders, filters, nowMs), [orders, filters, nowMs])
  const visibleCompleted = React.useMemo(
    () => filterCompletedBoardOrders(completedOrders, filters),
    [completedOrders, filters],
  )
  const hasFilter = isBoardFilterActive(filters)
  return {
    filters,
    matchingIds,
    toggleCounts,
    visibleCompleted,
    matchCount: hasFilter ? (matchingIds?.size ?? 0) + visibleCompleted.length : null,
    readyCount: hasFilter ? visibleCompleted.length : 0,
  }
}

import * as React from 'react'
import type { BoardCompletedOrder, BoardOrder } from '@/api/workshop'
import { filterCompletedBoardOrders, findMatchingBoardOrderIds, isBoardFilterActive } from './workshop-board-search'
import type { useWorkshopBoardUrlState } from './useWorkshopBoardUrlState'

/**
 * Board search result for the current URL state: matching order ids (`null` = no filter), the "ready for pickup"
 * orders to show and the match counts for the toolbar. "Overdue" is re-judged every minute like the card badges.
 */
export function useWorkshopBoardMatches(
  orders: BoardOrder[],
  completedOrders: BoardCompletedOrder[],
  urlState: ReturnType<typeof useWorkshopBoardUrlState>,
) {
  const { query, partsWaiting, overdue } = urlState
  const [nowMs, setNowMs] = React.useState(() => Date.now())
  React.useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 60_000)
    return () => window.clearInterval(timer)
  }, [])
  const matchingIds = React.useMemo(
    () => findMatchingBoardOrderIds(orders, { query, partsWaiting, overdue }, nowMs),
    [orders, query, partsWaiting, overdue, nowMs],
  )
  const visibleCompleted = React.useMemo(
    () => filterCompletedBoardOrders(completedOrders, { query, partsWaiting, overdue }),
    [completedOrders, query, partsWaiting, overdue],
  )
  const hasFilter = isBoardFilterActive({ query, partsWaiting, overdue })
  return {
    matchingIds,
    visibleCompleted,
    matchCount: hasFilter ? (matchingIds?.size ?? 0) + visibleCompleted.length : null,
    readyCount: hasFilter ? visibleCompleted.length : 0,
  }
}

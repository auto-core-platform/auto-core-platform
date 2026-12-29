import { useRef } from 'react'

import { useWorkshopOrderListState } from '@/api/workshop-order-list'
import { usePageWithinList } from '@/hooks/use-page-within-list'
import type { DataTableQueryParams } from '@/hooks/useDataTableQuery'
import { useListReturnPosition } from '@/hooks/useListReturnPosition'
import { useWorkshopOrderListRows } from './useWorkshopOrderListPendingRows'

/**
 * The list as the page shows it: data of the active mode, table rows and the user's place in them (AUT-4026:
 * back to the same row, and no page behind the end).
 */
export function useWorkshopOrderListView(queryParams: DataTableQueryParams) {
  const list = useWorkshopOrderListState(queryParams)
  usePageWithinList(queryParams.page, list.tableProps)
  const rows = useWorkshopOrderListRows(list.orders, list.isError)
  const listRef = useRef<HTMLDivElement | null>(null)
  useListReturnPosition(listRef, rows.loadedRows.length > 0)
  return { list, rows, listRef }
}

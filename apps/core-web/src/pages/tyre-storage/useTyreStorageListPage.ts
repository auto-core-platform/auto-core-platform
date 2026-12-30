import { useRef } from 'react'

import type { TyreStorageListFilterState } from '@/features/tyre-storage/tyre-storage-list-model'
import { useActionAccess } from '@/features/actions/use-action-access'
import { useDataTableQuery } from '@/hooks/useDataTableQuery'
import { useListReturnPosition } from '@/hooks/useListReturnPosition'

import { useTyreStorageListData } from './useTyreStorageListData'
import { useTyreStorageListFilterState } from './useTyreStorageListFilterState'

function toFilterState(
  state: ReturnType<typeof useTyreStorageListFilterState>,
): TyreStorageListFilterState & { viewMode: ReturnType<typeof useTyreStorageListFilterState>['viewMode'] } {
  return {
    search: state.search,
    season: state.season,
    status: state.status,
    locationId: state.locationId,
    customerId: state.customerId,
    dueFrom: state.dueFrom,
    dueTo: state.dueTo,
    fee: state.fee,
    condition: state.condition,
    viewMode: state.viewMode,
  }
}

export function useTyreStorageListPage() {
  const filterState = useTyreStorageListFilterState()
  const { queryParams, ...tableState } = useDataTableQuery({ defaultPageSize: 25 })
  const data = useTyreStorageListData(toFilterState(filterState), queryParams)

  // AUT-4026: back from a set lands on the same row.
  const listRef = useRef<HTMLDivElement | null>(null)
  useListReturnPosition(listRef, data.rows.length > 0)

  return { ...filterState, ...data, tableState, access: useActionAccess(), listRef }
}

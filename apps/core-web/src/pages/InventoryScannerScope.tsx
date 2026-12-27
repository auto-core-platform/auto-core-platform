import type * as React from 'react'
import type { ColumnFiltersState } from '@tanstack/react-table'
import type { InventoryItem } from '@/api/types'
import { useScannerEnterOpen } from './useScannerEnterOpen'

type ListState = { rows: readonly InventoryItem[]; tableProps: object }

type InventoryScannerScopeProps = {
    list: ListState
    columnFilters: ColumnFiltersState
    queryParams: { search?: string; filters: readonly { field: string; value?: unknown }[] }
    onOpen: (item: InventoryItem) => void
    children: React.ReactNode
}

const isScannedSku = (item: InventoryItem, term: string) => item.sku.toLowerCase() === term.toLowerCase()

/** AUT-1448: Enter in the parts search box opens the only hit once the list for the scanned code has loaded. */
export function InventoryScannerScope({ list, columnFilters, queryParams, onOpen, children }: InventoryScannerScopeProps) {
    const props = list.tableProps as { isLoading?: boolean; isFetching?: boolean; isPlaceholderData?: boolean }
    const nameFilter = queryParams.filters.find((filter) => filter.field === 'name')?.value as string | undefined
    const onKeyDownCapture = useScannerEnterOpen({
        typed: columnFilters.find((filter) => filter.id === 'name')?.value as string | undefined,
        applied: queryParams.search ?? nameFilter,
        rows: list.rows,
        isBusy: Boolean(props.isLoading || props.isFetching || props.isPlaceholderData),
        onOpen,
        isExact: isScannedSku,
    })
    return <div onKeyDownCapture={onKeyDownCapture}>{children}</div>
}

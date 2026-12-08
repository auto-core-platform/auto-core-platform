import * as React from 'react'
import type { ColumnFiltersState } from '@tanstack/react-table'
import { useNavigate } from 'react-router-dom'
import type { InventoryItem } from '@/api/types'

const MIN_SCAN_LENGTH = 4

type ScannerEnterOpenOptions<TRow> = {
    /** Text currently typed in the search box. */
    typed: string | undefined
    /** Search the list below was loaded for (debounced). */
    applied: string | undefined
    rows: readonly TRow[]
    isLoading: boolean
    onOpen: (row: TRow) => void
}

/**
 * AUT-1448: a barcode scanner types digits and sends Enter. When the list for exactly that input has one row,
 * Enter in the search box opens it instead of making the user click.
 */
export function useScannerEnterOpen<TRow>({ typed, applied, rows, isLoading, onOpen }: ScannerEnterOpenOptions<TRow>) {
    return React.useCallback(
        (event: React.KeyboardEvent<HTMLElement>) => {
            if (event.key !== 'Enter' || !(event.target instanceof HTMLInputElement)) return
            const term = (typed ?? '').trim()
            if (term.length < MIN_SCAN_LENGTH || term !== (applied ?? '').trim() || isLoading) return
            if (rows.length !== 1) return
            event.preventDefault()
            onOpen(rows[0])
        },
        [typed, applied, rows, isLoading, onOpen],
    )
}

/** The text typed into the parts search box (the `name` column filter). */
export function nameFilterValue(filters: ColumnFiltersState): string | undefined {
    return filters.find((filter) => filter.id === 'name')?.value as string | undefined
}

/** Opens an article's ledger, the same target as a click on its row. */
export function useOpenInventoryLedger() {
    const navigate = useNavigate()
    return React.useCallback(
        (item: InventoryItem) =>
            navigate(`/inventory/${item.id}/ledger?sku=${encodeURIComponent(item.sku)}`, { state: { item } }),
        [navigate],
    )
}

/** Wires the scanner shortcut to the parts list: typed text, loaded rows and the ledger target. */
export function useInventoryScannerOpen(
    list: { rows: readonly InventoryItem[]; tableProps: { isLoading?: boolean } },
    columnFilters: ColumnFiltersState,
    applied: string | undefined,
) {
    const openLedger = useOpenInventoryLedger()
    const onKeyDownCapture = useScannerEnterOpen({
        typed: nameFilterValue(columnFilters),
        applied,
        rows: list.rows,
        isLoading: Boolean(list.tableProps.isLoading),
        onOpen: openLedger,
    })
    return { onKeyDownCapture, openLedger }
}

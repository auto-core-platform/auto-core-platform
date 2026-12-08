import * as React from 'react'
import type { ColumnFiltersState } from '@tanstack/react-table'
import { useNavigate } from 'react-router-dom'
import type { InventoryItem } from '@/api/types'

const MIN_SCAN_LENGTH = 4

type ScannerEnterOpenOptions<TRow> = {
    /** Text currently typed in the search box. */
    typed: string | undefined
    /** Search the list query is sent with. Differs from `typed` when a global search overrides the box. */
    applied: string | undefined
    rows: readonly TRow[]
    /** True while the list is loading, refetching or still showing the previous search's rows as placeholder. */
    isBusy: boolean
    onOpen: (row: TRow) => void
}

/**
 * AUT-1448: a barcode scanner types digits and sends Enter a few milliseconds later, before the list for the full code
 * has loaded. Enter in the search box therefore remembers the scanned term and opens the only row once that query has
 * settled; several rows or none leave the list as it is.
 */
export function useScannerEnterOpen<TRow>({ typed, applied, rows, isBusy, onOpen }: ScannerEnterOpenOptions<TRow>) {
    const term = (typed ?? '').trim()
    const [pendingTerm, setPendingTerm] = React.useState<string | null>(null)
    const settled = !isBusy && term === (applied ?? '').trim()

    React.useEffect(() => {
        if (pendingTerm === null) return
        if (pendingTerm !== term) {
            setPendingTerm(null)
            return
        }
        if (!settled) return
        setPendingTerm(null)
        if (rows.length === 1) onOpen(rows[0])
    }, [pendingTerm, term, settled, rows, onOpen])

    return React.useCallback(
        (event: React.KeyboardEvent<HTMLElement>) => {
            const target = event.target
            if (event.key !== 'Enter' || !(target instanceof HTMLInputElement) || target.type !== 'text') return
            if (term.length < MIN_SCAN_LENGTH) return
            event.preventDefault()
            setPendingTerm(term)
        },
        [term],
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
    list: { rows: readonly InventoryItem[]; tableProps: object },
    columnFilters: ColumnFiltersState,
    applied: string | undefined,
) {
    const openLedger = useOpenInventoryLedger()
    const props = list.tableProps as { isLoading?: boolean; isFetching?: boolean; isPlaceholderData?: boolean }
    const onKeyDownCapture = useScannerEnterOpen({
        typed: nameFilterValue(columnFilters),
        applied,
        rows: list.rows,
        isBusy: Boolean(props.isLoading || props.isFetching || props.isPlaceholderData),
        onOpen: openLedger,
    })
    return { onKeyDownCapture, openLedger }
}

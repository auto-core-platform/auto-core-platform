import * as React from 'react'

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

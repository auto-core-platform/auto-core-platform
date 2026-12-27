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
    /** A row whose own code is the typed term (a scanned part label): it opens among other hits and however short. */
    isExact?: (row: TRow, term: string) => boolean
}

/** The only exact code match; without one, the only row, unless the term is too short to be a scan. */
function scannedRow<TRow>(rows: readonly TRow[], term: string, isExact?: (row: TRow, term: string) => boolean) {
    const exact = isExact ? rows.filter((row) => isExact(row, term)) : []
    if (exact.length === 1) return exact[0]
    return rows.length === 1 && term.length >= MIN_SCAN_LENGTH ? rows[0] : undefined
}

/**
 * AUT-1448: a barcode scanner types digits and sends Enter a few milliseconds later, before the list for the full code
 * has loaded. Enter in the search box therefore remembers the scanned term and opens the only row once that query has
 * settled; several rows or none leave the list as it is.
 */
export function useScannerEnterOpen<TRow>({ typed, applied, rows, isBusy, onOpen, isExact }: ScannerEnterOpenOptions<TRow>) {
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
        const row = scannedRow(rows, term, isExact)
        if (row !== undefined) onOpen(row)
    }, [pendingTerm, term, settled, rows, onOpen, isExact])

    return React.useCallback(
        (event: React.KeyboardEvent<HTMLElement>) => {
            const target = event.target
            if (event.key !== 'Enter' || !(target instanceof HTMLInputElement) || target.type !== 'text') return
            if (term.length < MIN_SCAN_LENGTH && !(isExact && term)) return
            event.preventDefault()
            setPendingTerm(term)
        },
        [term, isExact],
    )
}

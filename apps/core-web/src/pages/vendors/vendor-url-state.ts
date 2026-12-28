import { useCallback } from 'react'
import { useSearchParams } from 'react-router-dom'

/** Writes into the address without a new history entry; an empty value removes the parameter (AUT-3728). */
function useReplaceParams() {
  const [searchParams, setSearchParams] = useSearchParams()
  const replace = useCallback(
    (patch: Record<string, string>) => {
      setSearchParams(
        (current) => {
          const next = new URLSearchParams(current)
          for (const [key, value] of Object.entries(patch)) {
            if (value) next.set(key, value)
            else next.delete(key)
          }
          return next
        },
        { replace: true },
      )
    },
    [setSearchParams],
  )
  return [searchParams, replace] as const
}

/** The open tab of the supplier page lives in `?tab=`, so Back and reload come back to it. */
export function useVendorTabChange() {
  const [, replace] = useReplaceParams()
  return useCallback((tab: string) => replace({ tab }), [replace])
}

export type VendorInvoiceFilterPatch = Partial<{ search: string; from: string; to: string; openOnly: boolean }>

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/

/** Page and filters of the supplier's bill tab, read from and written to the address. */
export function useVendorInvoiceUrlState() {
  const [params, replace] = useReplaceParams()
  const day = (key: string) => {
    const value = params.get(key) ?? ''
    return ISO_DAY.test(value) ? value : ''
  }
  const page = Math.max(1, Math.trunc(Number(params.get('page'))) || 1)
  const setPage = useCallback((next: number) => replace({ page: next > 1 ? String(next) : '' }), [replace])
  /** A changed filter always starts on page 1. */
  const setFilter = useCallback(
    ({ search, openOnly, ...days }: VendorInvoiceFilterPatch) =>
      replace({
        ...days,
        ...(search === undefined ? {} : { q: search }),
        ...(openOnly === undefined ? {} : { open: openOnly ? '1' : '' }),
        page: '',
      }),
    [replace],
  )
  return {
    page,
    search: params.get('q') ?? '',
    from: day('from'),
    to: day('to'),
    openOnly: params.get('open') === '1',
    setPage,
    setFilter,
  }
}

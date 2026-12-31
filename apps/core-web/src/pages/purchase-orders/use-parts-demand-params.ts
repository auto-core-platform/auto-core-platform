import { useCallback } from 'react'
import { useSearchParams } from 'react-router-dom'

export type ShortageView = 'vendor' | 'make'

export const PARTS_DEMAND_SEARCH_MAX_LENGTH = 100

/** View, order and search of the parts demand, kept in the URL; changing one keeps the others (AUT-4406). */
export function usePartsDemandParams() {
  const [searchParams, setSearchParams] = useSearchParams()
  const setParam = useCallback(
    (name: 'view' | 'q', value: string | null) =>
      setSearchParams(
        (previous) => {
          const next = new URLSearchParams(previous)
          if (value) next.set(name, value)
          else next.delete(name)
          return next
        },
        { replace: true },
      ),
    [setSearchParams],
  )
  const setView = useCallback((view: ShortageView) => setParam('view', view === 'make' ? view : null), [setParam])
  const setSearch = useCallback((search: string) => setParam('q', search), [setParam])
  const view: ShortageView = searchParams.get('view') === 'make' ? 'make' : 'vendor'
  const allOrders = new URLSearchParams(searchParams)
  allOrders.delete('order')

  return {
    view,
    orderId: searchParams.get('order') || null,
    search: (searchParams.get('q') ?? '').slice(0, PARTS_DEMAND_SEARCH_MAX_LENGTH).trim(),
    /** Query string of the same page without the order filter. */
    allOrdersSearch: allOrders.toString(),
    setView,
    setSearch,
  }
}

export type PartsDemandParams = ReturnType<typeof usePartsDemandParams>

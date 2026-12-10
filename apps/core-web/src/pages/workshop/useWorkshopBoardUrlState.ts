import * as React from 'react'
import { useSearchParams } from 'react-router-dom'
import type { BoardViewMode } from '@/components/workshop/BoardViewToggle'
import { readWorkshopBoardViewMode } from './workshop-board-view-mode'

const QUERY_MAX_LENGTH = 100

function parseView(value: string | null): BoardViewMode | null {
  return value === 'mechanic' || value === 'bay' ? value : null
}

/**
 * Board view, search and filters live in the URL (`?view=`, `?q=`, `?parts=waiting`, `?overdue=1`), so reload, back
 * and a shared link keep them. Without `?view=` the last view from localStorage applies.
 */
export function useWorkshopBoardUrlState() {
  const [searchParams, setSearchParams] = useSearchParams()
  const urlView = parseView(searchParams.get('view'))

  const update = React.useCallback(
    (key: string, value: string | null, replace: boolean) => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev)
          if (value) next.set(key, value)
          else next.delete(key)
          return next
        },
        { replace },
      )
    },
    [setSearchParams],
  )

  const viewMode = urlView ?? readWorkshopBoardViewMode()

  // A link without ?view= gets the resolved view written in place, so back/forward entries all carry it.
  React.useEffect(() => {
    // Read at write time: a same-route link (no remount) must not bring back an older view.
    if (urlView === null) update('view', readWorkshopBoardViewMode(), true)
  }, [urlView, update])

  return {
    viewMode,
    query: (searchParams.get('q') ?? '').slice(0, QUERY_MAX_LENGTH),
    partsWaiting: searchParams.get('parts') === 'waiting',
    overdue: searchParams.get('overdue') === '1',
    setViewMode: (mode: BoardViewMode) => update('view', mode, false),
    setQuery: (value: string) => update('q', value || null, true),
    setPartsWaiting: (on: boolean) => update('parts', on ? 'waiting' : null, false),
    setOverdue: (on: boolean) => update('overdue', on ? '1' : null, false),
    clearFilters: () =>
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev)
          next.delete('q')
          next.delete('parts')
          next.delete('overdue')
          return next
        },
        { replace: false },
      ),
  }
}

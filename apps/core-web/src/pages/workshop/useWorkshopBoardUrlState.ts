import * as React from 'react'
import { useSearchParams } from 'react-router-dom'
import type { BoardViewMode } from '@/components/workshop/BoardViewToggle'
import { parseWorkshopBoardViewMode, readWorkshopBoardViewMode } from './workshop-board-view-mode'
import type { BoardToggle } from './workshop-board-search'

const QUERY_MAX_LENGTH = 100

const TOGGLE_PARAMS: Record<BoardToggle, { key: string; value: string }> = {
  dueToday: { key: 'due', value: 'today' },
  late: { key: 'overdue', value: '1' },
  partsWaiting: { key: 'parts', value: 'waiting' },
  customerWaiting: { key: 'customer', value: 'waiting' },
}

/**
 * Board view, search and filters live in the URL (`?view=`, `?q=`, `?due=today`, `?overdue=1` for late,
 * `?parts=waiting`, `?customer=waiting`, `?mechanic=`), so reload, back and a shared link keep them. Without `?view=` the last view from localStorage applies.
 */
export function useWorkshopBoardUrlState() {
  const [searchParams, setSearchParams] = useSearchParams()
  const urlView = parseWorkshopBoardViewMode(searchParams.get('view'))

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

  const isOn = (toggle: BoardToggle) => searchParams.get(TOGGLE_PARAMS[toggle].key) === TOGGLE_PARAMS[toggle].value

  return {
    viewMode,
    query: (searchParams.get('q') ?? '').slice(0, QUERY_MAX_LENGTH),
    dueToday: isOn('dueToday'),
    late: isOn('late'),
    partsWaiting: isOn('partsWaiting'),
    customerWaiting: isOn('customerWaiting'),
    mechanicId: searchParams.get('mechanic'),
    setViewMode: (mode: BoardViewMode) => update('view', mode, false),
    setQuery: (value: string) => update('q', value || null, true),
    setToggle: (toggle: BoardToggle, on: boolean) =>
      update(TOGGLE_PARAMS[toggle].key, on ? TOGGLE_PARAMS[toggle].value : null, false),
    setMechanicId: (id: string | null) => update('mechanic', id, false),
    clearFilters: () =>
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev)
          next.delete('q')
          next.delete('mechanic')
          for (const { key } of Object.values(TOGGLE_PARAMS)) next.delete(key)
          return next
        },
        { replace: false },
      ),
  }
}

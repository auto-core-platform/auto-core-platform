import * as React from 'react'
import { useSearchParams } from 'react-router-dom'
import type { BoardViewMode } from '@/components/workshop/BoardViewToggle'

export const WORKSHOP_BOARD_VIEW_MODE_KEY = 'workshop-board-view-mode'
export const WORKSHOP_BOARD_VIEW_PARAM = 'view'

export function parseWorkshopBoardViewMode(value: string | null | undefined): BoardViewMode | null {
  return value === 'mechanic' || value === 'bay' || value === 'status' ? value : null
}

/** The URL wins (shareable link); the last choice in this browser is the fallback. */
export function readWorkshopBoardViewMode(urlValue?: string | null): BoardViewMode {
  const fromUrl = parseWorkshopBoardViewMode(urlValue)
  if (fromUrl) return fromUrl
  try {
    const stored = parseWorkshopBoardViewMode(window.localStorage.getItem(WORKSHOP_BOARD_VIEW_MODE_KEY))
    if (stored) return stored
  } catch {
    // ignore
  }
  return 'mechanic'
}

/** Board view from the URL (`?view=`), remembered in this browser; changing it keeps the other URL params. */
export function useWorkshopBoardViewMode(): [BoardViewMode, (mode: BoardViewMode) => void] {
  const [searchParams, setSearchParams] = useSearchParams()
  const viewMode = readWorkshopBoardViewMode(searchParams.get(WORKSHOP_BOARD_VIEW_PARAM))
  const setViewMode = React.useCallback(
    (mode: BoardViewMode) =>
      setSearchParams(
        (previous) => {
          const next = new URLSearchParams(previous)
          next.set(WORKSHOP_BOARD_VIEW_PARAM, mode)
          return next
        },
        { replace: true },
      ),
    [setSearchParams],
  )

  React.useEffect(() => {
    try {
      window.localStorage.setItem(WORKSHOP_BOARD_VIEW_MODE_KEY, viewMode)
    } catch {
      // ignore
    }
  }, [viewMode])

  return [viewMode, setViewMode]
}

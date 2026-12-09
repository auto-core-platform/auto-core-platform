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

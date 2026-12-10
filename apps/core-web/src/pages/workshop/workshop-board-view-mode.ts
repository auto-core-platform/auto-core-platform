import type { BoardViewMode } from '@/components/workshop/BoardViewToggle'

export const WORKSHOP_BOARD_VIEW_MODE_KEY = 'workshop-board-view-mode'

export function parseWorkshopBoardViewMode(value: string | null | undefined): BoardViewMode | null {
  return value === 'mechanic' || value === 'bay' || value === 'status' ? value : null
}

export function readWorkshopBoardViewMode(): BoardViewMode {
  try {
    const stored = parseWorkshopBoardViewMode(window.localStorage.getItem(WORKSHOP_BOARD_VIEW_MODE_KEY))
    if (stored) return stored
  } catch {
    // ignore
  }
  return 'mechanic'
}

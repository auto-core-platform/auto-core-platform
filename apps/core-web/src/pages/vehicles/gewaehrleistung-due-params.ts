import type { GewaehrleistungDueWindow, GewaehrleistungFollowUpStand } from '@/api/vehicle-stock'

/** The URL values of the warranty-due list; the dashboard widget reads the same ones. */
export const DUE_WINDOWS: readonly GewaehrleistungDueWindow[] = [30, 60, 90, 'expired']
export const DUE_STANDS: readonly GewaehrleistungFollowUpStand[] = ['ACTIVE', 'FOLLOW_UP_DUE', 'OPEN', 'IN_PROGRESS', 'DONE', 'ALL']

export const DEFAULT_DUE_WINDOW: GewaehrleistungDueWindow = 30
export const DEFAULT_DUE_STAND: GewaehrleistungFollowUpStand = 'ACTIVE'

/** Unknown or hand-edited values (`?days=45`) fall back to the default window instead of reaching the API. */
export function parseDueWindow(value: string | null): GewaehrleistungDueWindow {
  return DUE_WINDOWS.find((window) => String(window) === value) ?? DEFAULT_DUE_WINDOW
}

export function parseDueStand(value: string | null): GewaehrleistungFollowUpStand {
  return DUE_STANDS.find((stand) => stand === value) ?? DEFAULT_DUE_STAND
}

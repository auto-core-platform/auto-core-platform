import type { FreeSlotSearch } from '@/api/workshop-free-slots'
import { hoursToMinutes, SLOT_SEARCH_DEFAULT_HOURS } from './free-slots'

export const ANY_BAY = 'all'

/** The search form; the submitted search lives in the URL, so reload and "back" keep it. */
export type SlotDraft = {
  hours: string
  bayId: string
  fromDate: string
  timeOfDay: '' | 'morning' | 'afternoon'
  weekdays: string[]
}

const PARAMS = {
  hours: 'slotHours',
  bayId: 'slotBay',
  fromDate: 'slotFrom',
  timeOfDay: 'slotTime',
  weekdays: 'slotDays',
} as const

export function readSlotDraft(params: URLSearchParams): SlotDraft {
  const time = params.get(PARAMS.timeOfDay)
  const fromDate = params.get(PARAMS.fromDate) ?? ''
  return {
    hours: params.get(PARAMS.hours) ?? String(SLOT_SEARCH_DEFAULT_HOURS),
    bayId: params.get(PARAMS.bayId) || ANY_BAY,
    fromDate: /^\d{4}-\d{2}-\d{2}$/.test(fromDate) ? fromDate : '',
    timeOfDay: time === 'morning' || time === 'afternoon' ? time : '',
    weekdays: (params.get(PARAMS.weekdays) ?? '').split(',').filter((day) => /^[1-7]$/.test(day)),
  }
}

/** A bay of another site (the URL survives a site switch) is dropped: the search then covers all bays. */
export function withKnownBay(params: URLSearchParams, bayIds: string[]): URLSearchParams {
  const bayId = params.get(PARAMS.bayId)
  if (!bayId || bayIds.includes(bayId)) return params
  const next = new URLSearchParams(params)
  next.delete(PARAMS.bayId)
  return next
}

/** The API search of a draft; null when the duration is invalid. */
export function toSlotSearch(draft: SlotDraft): FreeSlotSearch | null {
  const durationMinutes = hoursToMinutes(draft.hours)
  if (durationMinutes === null) return null
  return {
    durationMinutes,
    fromDate: draft.fromDate || undefined,
    bayId: draft.bayId === ANY_BAY ? undefined : draft.bayId,
    timeOfDay: draft.timeOfDay || undefined,
    weekdays: draft.weekdays.length ? [...draft.weekdays].sort().join(',') : undefined,
    multiDay: true,
  }
}

/** The search submitted in the URL; `null` when there is none, `{ search: null }` when its duration is invalid. */
export function readSubmittedSearch(params: URLSearchParams): { search: FreeSlotSearch | null } | null {
  return params.has(PARAMS.hours) ? { search: toSlotSearch(readSlotDraft(params)) } : null
}

/** Writes the shown search into the URL params; without one the params are removed. */
export function writeSlotSearch(params: URLSearchParams, search: FreeSlotSearch | null): void {
  for (const name of Object.values(PARAMS)) params.delete(name)
  if (!search) return
  params.set(PARAMS.hours, String(search.durationMinutes / 60))
  if (search.bayId) params.set(PARAMS.bayId, search.bayId)
  if (search.fromDate) params.set(PARAMS.fromDate, search.fromDate)
  if (search.timeOfDay) params.set(PARAMS.timeOfDay, search.timeOfDay)
  if (search.weekdays) params.set(PARAMS.weekdays, search.weekdays)
}

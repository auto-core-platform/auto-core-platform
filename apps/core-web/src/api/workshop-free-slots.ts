import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { parseHttpError } from '@/lib/error-utils'
import { fetchWithAuth } from './client'
import type { components } from './generated/openapi'
import { workshopKeys } from './workshop'

export type FreeSlotsResult = components['schemas']['PlannerSlotsResponseDto']

export type FreeSlotSearch = {
  durationMinutes: number
  fromDate?: string
  bayId?: string
  /** The existing order the slot is for: the server holds back days inside its withdrawal period. */
  orderId?: string
  timeOfDay?: 'morning' | 'afternoon'
  /** "3,5": 1 = Monday to 7 = Sunday. */
  weekdays?: string
  /** Also propose windows over several days for work longer than a day. */
  multiDay?: boolean
  /** Number of proposals; the server's default without it. */
  limit?: number
}

async function fetchFreeSlots(search: FreeSlotSearch & { maxPerDay?: number }, after?: string): Promise<FreeSlotsResult> {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries({ ...search, after })) {
    if (value !== undefined) params.set(key, String(value))
  }
  const response = await fetchWithAuth(`/api/workshop/planner/slots?${params.toString()}`)
  if (!response.ok) throw await parseHttpError(response)
  return response.json()
}

/** Next free slots of the active site; runs only while a search is submitted. */
export function useWorkshopFreeSlots(search: FreeSlotSearch | null) {
  return useQuery<FreeSlotsResult>({
    queryKey: workshopKeys.freeSlots(search),
    enabled: search !== null,
    queryFn: () => fetchFreeSlots(search as FreeSlotSearch),
  })
}

/** Proposals per day in the paged search, so the first page spreads over several days. */
const PAGED_SLOTS_PER_DAY = 2

/** The same search in pages: each next page starts after the last slot shown. */
export function useWorkshopFreeSlotPages(search: FreeSlotSearch) {
  return useInfiniteQuery({
    queryKey: workshopKeys.freeSlotPages(search),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => fetchFreeSlots({ ...search, maxPerDay: PAGED_SLOTS_PER_DAY }, pageParam),
    getNextPageParam: (last) => (last.hasMore ? last.slots.at(-1)?.startAt : undefined),
  })
}

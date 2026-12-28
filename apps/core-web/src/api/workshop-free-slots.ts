import { useQuery } from '@tanstack/react-query'
import { parseHttpError } from '@/lib/error-utils'
import { fetchWithAuth } from './client'
import type { components } from './generated/openapi'
import { workshopKeys } from './workshop'

export type FreeSlotsResult = components['schemas']['PlannerSlotsResponseDto']

export type FreeSlotSearch = { durationMinutes: number; fromDate?: string; bayId?: string; multiDay?: boolean }

/** Next free slots of the active site; runs only while a search is submitted. */
export function useWorkshopFreeSlots(search: FreeSlotSearch | null) {
  return useQuery<FreeSlotsResult>({
    queryKey: workshopKeys.freeSlots(search),
    enabled: search !== null,
    queryFn: async () => {
      const params = new URLSearchParams({ durationMinutes: String(search?.durationMinutes) })
      if (search?.fromDate) params.set('fromDate', search.fromDate)
      if (search?.bayId) params.set('bayId', search.bayId)
      if (search?.multiDay) params.set('multiDay', 'true')
      const response = await fetchWithAuth(`/api/workshop/planner/slots?${params.toString()}`)
      if (!response.ok) throw await parseHttpError(response)
      return response.json()
    },
  })
}

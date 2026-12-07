import { useQuery } from '@tanstack/react-query'
import { fetchWithAuth } from './client'
import type { components } from './generated/openapi'
import { parseErrorResponse, WORKSHOP_API, workshopKeys } from './workshop'

export type WorkshopStagingTotes = components['schemas']['WorkshopStagingTotesResponseDto']

/** Staging totes of the site with the holding order and the free tote to preselect. */
export function useWorkshopStagingTotes(orderId: string | null, enabled: boolean) {
  return useQuery<WorkshopStagingTotes>({
    queryKey: workshopKeys.stagingTotes(orderId ?? ''),
    queryFn: async () => {
      const response = await fetchWithAuth(`${WORKSHOP_API}/orders/${orderId}/staging-totes`)
      if (!response.ok) throw await parseErrorResponse(response, 'Failed to fetch staging totes')
      return response.json()
    },
    enabled: enabled && !!orderId,
  })
}

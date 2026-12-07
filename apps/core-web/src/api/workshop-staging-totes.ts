import { useQuery } from '@tanstack/react-query'
import { fetchWithAuth } from './client'
import type { components } from './generated/openapi'
import { parseHttpError } from '@/lib/error-utils'
import { workshopKeys } from './workshop'

const WORKSHOP_API = '/api/workshop'

export const stagingTotesKey = (orderId?: string) =>
  [...workshopKeys.all, 'staging-totes', ...(orderId ? [orderId] : [])] as const

export type WorkshopStagingTotes = components['schemas']['WorkshopStagingTotesResponseDto']

/** Staging totes of the site with the holding order and the free tote to preselect. */
export function useWorkshopStagingTotes(orderId: string | null, enabled: boolean) {
  return useQuery<WorkshopStagingTotes>({
    queryKey: stagingTotesKey(orderId ?? ''),
    queryFn: async () => {
      const response = await fetchWithAuth(`${WORKSHOP_API}/orders/${orderId}/staging-totes`)
      if (!response.ok) throw await parseHttpError(response, 'Failed to fetch staging totes')
      return response.json()
    },
    enabled: enabled && !!orderId,
  })
}

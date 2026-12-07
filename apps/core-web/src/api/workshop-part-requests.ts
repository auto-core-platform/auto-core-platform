import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { parseHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'
import type { WorkshopPartRequest } from '@/api/types'
import { fetchWithAuth } from './client'
import { workshopKeys } from './workshop'

const PART_REQUESTS_API = '/api/workshop/part-requests'
const partRequestsKey = () => [...workshopKeys.all, 'part-requests'] as const

/** Open part requests without a catalog article, for parts staff (AUT-2048). */
export function useWorkshopPartRequests(enabled = true) {
  return useQuery<WorkshopPartRequest[]>({
    queryKey: partRequestsKey(),
    enabled,
    queryFn: async () => {
      const response = await fetchWithAuth(PART_REQUESTS_API)
      if (!response.ok) {
        throw await parseHttpError(response, i18n.t('workshop:pick.requests.loadFailed'))
      }
      const json = (await response.json()) as { data: WorkshopPartRequest[] }
      return json.data
    },
  })
}

export const useAssignWorkshopPartRequest = () => {
  const queryClient = useQueryClient()
  return useMutation<unknown, Error, { lineItemId: string; catalogItemId: string }>({
    mutationKey: ['workshop', 'part-request', 'assign'],
    mutationFn: async ({ lineItemId, catalogItemId }) => {
      const response = await fetchWithAuth(`${PART_REQUESTS_API}/${lineItemId}/assign`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ catalogItemId }),
      })
      if (!response.ok) {
        throw await parseHttpError(response, i18n.t('workshop:pick.requests.assignFailed'))
      }
      return response.json()
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: partRequestsKey() })
      queryClient.invalidateQueries({ queryKey: workshopKeys.pickList() })
      queryClient.invalidateQueries({ queryKey: workshopKeys.orders() })
    },
  })
}

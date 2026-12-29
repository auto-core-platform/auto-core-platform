import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { parseHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'
import type { WorkshopPartRequest } from '@/api/types'
import { fetchWithAuth } from './client'
import { inventoryKeys } from './inventory'
import { partsShortageKeys } from './parts-requisitions'
import { workshopKeys } from './workshop'

const PART_REQUESTS_API = '/api/workshop/part-requests'
const partRequestsKey = (status: PartRequestFilter = 'open') => [...workshopKeys.partRequests(), status] as const

/** `cancelled` lists the requests cancelled within the last 7 days (AUT-2506). */
export type PartRequestFilter = 'open' | 'cancelled'

/** Open part requests without a catalog article, for parts staff (AUT-2048). */
export function useWorkshopPartRequests(enabled = true, status: PartRequestFilter = 'open') {
  return useQuery<WorkshopPartRequest[]>({
    queryKey: partRequestsKey(status),
    enabled,
    queryFn: async () => {
      const response = await fetchWithAuth(status === 'open' ? PART_REQUESTS_API : `${PART_REQUESTS_API}?status=${status}`)
      if (!response.ok) {
        throw await parseHttpError(response, i18n.t('workshop:pick.requests.loadFailed'))
      }
      const json = (await response.json()) as { data: WorkshopPartRequest[] }
      return json.data
    },
  })
}

/** The lists that show a part line's state: requests, pick queue and orders. */
function invalidatePartLineViews(queryClient: QueryClient) {
  queryClient.invalidateQueries({ queryKey: workshopKeys.partRequests() })
  queryClient.invalidateQueries({ queryKey: workshopKeys.pickList() })
  queryClient.invalidateQueries({ queryKey: workshopKeys.orders() })
}

/** Lists and pages that change when a request gets its article or loses it again. */
function useInvalidateAssignmentViews() {
  const queryClient = useQueryClient()
  return () => {
    invalidatePartLineViews(queryClient)
    // A line that just got its article becomes orderable on the shortages page (AUT-2309).
    queryClient.invalidateQueries({ queryKey: partsShortageKeys.all })
    // The free stock in the article search changes with the reservation (AUT-4110).
    queryClient.invalidateQueries({ queryKey: inventoryKeys.all })
  }
}

export const useAssignWorkshopPartRequest = () => {
  const invalidate = useInvalidateAssignmentViews()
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
    onSuccess: invalidate,
  })
}

/** "Rückgängig" after an assignment (AUT-4110). */
export const useUndoWorkshopPartRequestAssignment = () => {
  const invalidate = useInvalidateAssignmentViews()
  return useMutation<unknown, Error, { lineItemId: string }>({
    mutationKey: ['workshop', 'part-request', 'assign-undo'],
    mutationFn: async ({ lineItemId }) => {
      const response = await fetchWithAuth(`${PART_REQUESTS_API}/${lineItemId}/assign/undo`, { method: 'POST' })
      if (!response.ok) {
        throw await parseHttpError(response, i18n.t('workshop:pick.requests.undoFailed'))
      }
      return response.json()
    },
    // A refused undo means the line changed: reload as well.
    onSettled: invalidate,
  })
}

/** AUT-4089: takes an advisor's free-text part out of picking (external part, cost line), or back in. */
export const useSetWorkshopPartPickExclusion = () => {
  const queryClient = useQueryClient()
  return useMutation<unknown, Error, { lineItemId: string; excluded: boolean }>({
    mutationKey: ['workshop', 'part-request', 'pick-exclusion'],
    mutationFn: async ({ lineItemId, excluded }) => {
      const response = await fetchWithAuth(`${PART_REQUESTS_API}/${lineItemId}/pick-exclusion`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ excluded }),
      })
      if (!response.ok) {
        throw await parseHttpError(response, i18n.t('workshop:pick.requests.excludeFailed'))
      }
      return response.json()
    },
    onSuccess: () => invalidatePartLineViews(queryClient),
  })
}

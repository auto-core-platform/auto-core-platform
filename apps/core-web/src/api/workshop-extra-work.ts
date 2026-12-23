import { useMutation, useQueryClient } from '@tanstack/react-query'
import { fetchWithAuth } from './client'
import { throwApiResponseError } from './api-error'
import { workshopKeys } from './workshop'
import { workshopEstimateKeys } from './workshop-estimates'
import type { components } from './generated/openapi'

export type ResolveWorkshopExtraWorkBody = components['schemas']['ResolveWorkshopExtraWorkDto']

/** AUT-3871: records how declined or unconfirmed extra work is settled. */
export function useResolveWorkshopExtraWork() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['workshop', 'extraWork', 'resolve'],
    mutationFn: async ({ orderId, body }: { orderId: string; body: ResolveWorkshopExtraWorkBody }) => {
      const response = await fetchWithAuth(`/api/workshop/orders/${orderId}/extra-work-resolution`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      if (!response.ok) await throwApiResponseError(response, 'Failed to resolve extra work')
    },
    onSuccess: (_result, { orderId }) =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: workshopKeys.orders() }),
        queryClient.invalidateQueries({ queryKey: workshopKeys.order(orderId) }),
        queryClient.invalidateQueries({ queryKey: workshopEstimateKeys.all }),
      ]),
  })
}

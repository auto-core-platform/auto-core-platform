import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { fetchWithAuth } from './client'
import { throwApiResponseError } from './api-error'
import { workshopKeys } from './workshop'
import { workshopEstimateKeys } from './workshop-estimates'
import type { components } from './generated/openapi'

export type ResolveWorkshopExtraWorkBody = components['schemas']['ResolveWorkshopExtraWorkDto']

export type WorkshopExtraWorkIssued = components['schemas']['WorkshopExtraWorkIssuedDto']

/** AUT-4400: the issued parts that limiting the order cannot remove. */
export function useWorkshopExtraWorkIssued(orderId: string) {
  return useQuery({
    queryKey: [...workshopKeys.order(orderId), 'extra-work-issued'],
    queryFn: async (): Promise<WorkshopExtraWorkIssued> => {
      const response = await fetchWithAuth(`/api/workshop/orders/${orderId}/extra-work-resolution`)
      if (!response.ok) await throwApiResponseError(response, 'Failed to load issued extra parts')
      return (await response.json()) as WorkshopExtraWorkIssued
    },
    // The dialog asks every time: parts are issued and taken back in between.
    gcTime: 0,
  })
}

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

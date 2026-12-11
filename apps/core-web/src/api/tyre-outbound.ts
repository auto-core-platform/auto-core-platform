import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { components } from '@/api/generated/openapi'
import { useAuthSession } from './auth-session'
import { fetchWithAuth } from './client'
import { i18n } from '@/lib/i18n'
import { throwHttpError } from '@/lib/error-utils'

export type TyreOutboundState = components['schemas']['TyreOutboundAssignmentStateDto']

export const tyreOutboundKeys = {
  all: ['tyre-outbound'] as const,
  order: (siteId: string | null, orderId: string) => [...tyreOutboundKeys.all, 'order', siteId, orderId] as const,
}

const orderPath = (orderId: string) => `/api/tyre-outbound-assignments/orders/${encodeURIComponent(orderId)}`

export function useTyreOutboundState(orderId: string, enabled: boolean) {
  const siteId = useAuthSession().data?.activeSiteId ?? null
  return useQuery<TyreOutboundState>({
    queryKey: tyreOutboundKeys.order(siteId, orderId),
    enabled,
    queryFn: async ({ signal }) => {
      const response = await fetchWithAuth(orderPath(orderId), { signal })
      if (!response.ok) await throwHttpError(response, i18n.t('inventory:tyreStorage.outbound.loadFailed'))
      return response.json()
    },
  })
}

/** Assigns the set (`tyreSetId`) or removes the assignment (`null`) of the order. */
export function useTyreOutboundChange(orderId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['tyre-outbound', 'change'],
    networkMode: 'always',
    retry: false,
    mutationFn: async (tyreSetId: string | null) => {
      const response = await fetchWithAuth(
        orderPath(orderId),
        tyreSetId === null
          ? { method: 'DELETE' }
          : { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tyreSetId }) },
      )
      if (!response.ok) await throwHttpError(response, i18n.t('inventory:tyreStorage.outbound.failed'))
      return (await response.json()) as TyreOutboundState
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: tyreOutboundKeys.all }),
  })
}

import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { parseHttpError } from '@/lib/error-utils'
import { fetchWithAuth } from './client'
import { workshopKeys } from './workshop'
import type { components } from './generated/openapi'

export type WorkshopOrderHistoryEntry = components['schemas']['WorkshopOrderHistoryEntryDto']
export type WorkshopOrderHistoryChange = components['schemas']['WorkshopOrderHistoryChangeDto']

/** Who created and changed the order; loaded once opened and again after the order changed. */
export function useWorkshopOrderHistory(orderId: string, version: string, enabled: boolean) {
  return useQuery({
    queryKey: workshopKeys.history(orderId, version),
    enabled,
    placeholderData: keepPreviousData,
    queryFn: async (): Promise<WorkshopOrderHistoryEntry[]> => {
      const response = await fetchWithAuth(`/api/workshop/orders/${orderId}/history`)
      if (!response.ok) throw await parseHttpError(response, 'Failed to load order history')
      const body = (await response.json()) as components['schemas']['WorkshopOrderHistoryResponseDto']
      return body.data
    },
  })
}

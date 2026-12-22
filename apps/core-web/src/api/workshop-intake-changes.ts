import { useQuery } from '@tanstack/react-query'
import { parseHttpError } from '@/lib/error-utils'
import { fetchWithAuth } from './client'
import { workshopKeys } from './workshop'
import type { components } from './generated/openapi'

export type WorkshopOrderIntakeChange = components['schemas']['WorkshopOrderIntakeChangeEntryDto']

export const intakeChangesKey = (orderId: string) => [...workshopKeys.detail(orderId), 'intake-changes'] as const

/** History of callback number, approval limit, odometer and fuel level of an order; loaded once opened. */
export function useWorkshopOrderIntakeChanges(orderId: string, enabled: boolean) {
  return useQuery({
    queryKey: intakeChangesKey(orderId),
    enabled,
    queryFn: async (): Promise<WorkshopOrderIntakeChange[]> => {
      const response = await fetchWithAuth(`/api/workshop/orders/${orderId}/intake-changes`)
      if (!response.ok) throw await parseHttpError(response, 'Failed to load intake changes')
      const body = (await response.json()) as components['schemas']['WorkshopOrderIntakeChangesResponseDto']
      return body.data
    },
  })
}

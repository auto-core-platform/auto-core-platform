import { useQuery } from '@tanstack/react-query'
import { throwHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'
import { fetchWithAuth } from './client'
import type { WarrantyPayerOptions } from './types'
import { workshopKeys } from './workshop/keys'

export const warrantyPayerOptionsKey = (orderId: string) => workshopKeys.payerOptions(orderId)

/** AUT-4587: who warranty and goodwill work of an order would be billed to. */
export function useWarrantyPayerOptions(orderId: string, enabled: boolean) {
  return useQuery({
    queryKey: warrantyPayerOptionsKey(orderId),
    queryFn: async (): Promise<WarrantyPayerOptions> => {
      const response = await fetchWithAuth(`/api/invoices/workshop-orders/${orderId}/payer-options`)
      if (!response.ok) {
        await throwHttpError(response, i18n.t('workshop:taskPayer.loadFailed'))
      }
      return (await response.json()) as WarrantyPayerOptions
    },
    enabled,
  })
}

import { useQuery } from '@tanstack/react-query'
import { throwHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'
import { fetchWithAuth } from './client'
import { invoiceKeys } from './sales'
import type { OrderCostBearerSummary } from './types'

/**
 * AUT-4047: what each cost bearer pays on a workshop order. `signature` describes the order state the
 * numbers belong to, so a changed line or an issued invoice reads them again.
 */
export function useOrderCostBearers(orderId: string, signature: string, enabled: boolean) {
  return useQuery({
    queryKey: [...invoiceKeys.all, 'order-cost-bearers', orderId, signature],
    queryFn: async (): Promise<OrderCostBearerSummary> => {
      const response = await fetchWithAuth(`/api/invoices/workshop-orders/${orderId}/cost-bearers`)
      if (!response.ok) {
        await throwHttpError(response, i18n.t('workshop:costBearers.loadFailed'))
      }
      return (await response.json()) as OrderCostBearerSummary
    },
    enabled,
    // Keeps the last numbers of the same order on screen while the new state is read.
    placeholderData: (previous, query) => (query?.queryKey[2] === orderId ? previous : undefined),
  })
}

import { useQuery } from '@tanstack/react-query'
import type { components } from './generated/openapi'
import { fetchWithAuth } from './client'
import { throwHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'
import type { SalesOrder } from '@/api/types'

export type SalesOrderCheckout = components['schemas']['SalesOrderCheckoutDto']

/** Not under the order keys: their optimistic patches expect an order. */
export const salesOrderCheckoutKeys = {
  all: ['sales-order-checkout'] as const,
  preview: (order: SalesOrder) =>
    [...salesOrderCheckoutKeys.all, order.id, order.updatedAt, order.status, order.invoice?.status ?? null] as const,
}

/** A change of the order asks again. */
export function useSalesOrderCheckoutPreview(order: SalesOrder, enabled: boolean) {
  return useQuery<SalesOrderCheckout>({
    enabled,
    queryKey: salesOrderCheckoutKeys.preview(order),
    staleTime: 0,
    queryFn: async () => {
      const response = await fetchWithAuth(`/api/sales-orders/${order.id}/checkout`)
      if (!response.ok) await throwHttpError(response, i18n.t('sales:errors.generic'))
      return response.json() as Promise<SalesOrderCheckout>
    },
  })
}

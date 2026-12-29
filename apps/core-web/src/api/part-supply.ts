import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { parseHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'
import { fetchWithAuth } from './client'
import type { components } from './generated/openapi'

export type PartSupply = components['schemas']['PartSupplyDto']
export type PartSupplyLine = components['schemas']['PartSupplyLineDto']
export type PartSupplyOrder = components['schemas']['PartSupplyOrderDto']
export type PartLineStock = components['schemas']['PartLineStockDto']
export type PartSupplyKind = 'workshop' | 'sales'

export const partSupplyKeys = {
  order: (kind: PartSupplyKind, orderId: string) => ['part-supply', kind, orderId] as const,
}

/** Open purchase orders and shipped transfers per line of one order (AUT-3297). */
export function usePartSupply(kind: PartSupplyKind, orderId: string, revision = '') {
  return useQuery<PartSupply>({
    queryKey: [...partSupplyKeys.order(kind, orderId), revision],
    // The lines keep their delivery days while a changed order is read again.
    placeholderData: keepPreviousData,
    // The advisor answers a customer on the phone: a delivery day changed on the purchase order must show.
    refetchOnMount: 'always',
    queryFn: async () => {
      const path = kind === 'workshop' ? `/api/workshop/orders/${orderId}` : `/api/sales-orders/${orderId}`
      const response = await fetchWithAuth(`${path}/part-supply`)
      if (!response.ok) throw await parseHttpError(response, i18n.t('workshop:partSupply.loadFailed'))
      return response.json() as Promise<PartSupply>
    },
  })
}

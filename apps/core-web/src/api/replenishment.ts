import { useQuery } from '@tanstack/react-query'
import { parseHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'
import type { components } from './generated/openapi'
import { fetchWithAuth } from './client'
import { purchaseOrderKeys } from './purchase-orders'

export type ReplenishmentLine = components['schemas']['ReplenishmentLineDto']

/** Stock articles below their minimum at the active site (AUT-3142). */
export function useReplenishment() {
  return useQuery<ReplenishmentLine[]>({
    queryKey: purchaseOrderKeys.replenishment(),
    staleTime: 0,
    queryFn: async () => {
      const response = await fetchWithAuth('/api/parts-replenishment')
      if (!response.ok) throw await parseHttpError(response, i18n.t('finance:shortages.refill.loadFailed'))
      return (await response.json()) as ReplenishmentLine[]
    },
  })
}

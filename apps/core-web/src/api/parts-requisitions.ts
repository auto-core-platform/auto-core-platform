import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { parseHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'
import type { PartsShortage, PurchaseOrder } from './types'
import { fetchWithAuth } from './client'
import { purchaseOrderKeys } from './purchase-orders'

const REQUISITIONS_API = '/api/parts-requisitions'

export const partsShortageKeys = {
  all: ['parts-requisitions', 'shortages'] as const,
}

/** Open part lines of workshop orders that no reservation covers yet, for parts staff. */
export function usePartsShortages(enabled = true) {
  return useQuery<PartsShortage[]>({
    queryKey: partsShortageKeys.all,
    enabled,
    queryFn: async () => {
      const response = await fetchWithAuth(`${REQUISITIONS_API}/shortages`)
      if (!response.ok) {
        throw await parseHttpError(response, i18n.t('finance:shortages.loadFailed'))
      }
      return ((await response.json()) as { data: PartsShortage[] }).data
    },
  })
}

export type ShortageOrderLine = { shortage: PartsShortage; unitCost: number }

export type ShortageOrderInput = {
  vehicleMakeBrandId: number
  vendorId: string
  lines: ShortageOrderLine[]
}

/**
 * Raises the requisition and orders it from one vendor in a single request (AUT-2758): when the order
 * is rejected nothing is kept, so the shortages stay in the queue for every session.
 */
export function useOrderShortages() {
  const queryClient = useQueryClient()
  return useMutation<PurchaseOrder, Error, ShortageOrderInput>({
    mutationKey: [...partsShortageKeys.all, 'order'],
    mutationFn: async ({ vehicleMakeBrandId, vendorId, lines }) => {
      const response = await fetchWithAuth(`${REQUISITIONS_API}/order`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          vehicleMakeBrandId,
          vendorId,
          items: lines.map(({ shortage, unitCost }) => ({
            workshopTaskLineItemId: shortage.workshopTaskLineItemId,
            quantity: Number(shortage.shortageQuantity),
            unitCost,
          })),
        }),
      })
      if (!response.ok) throw await parseHttpError(response, i18n.t('finance:shortages.orderFailed'))
      return (await response.json()) as PurchaseOrder
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: partsShortageKeys.all })
      void queryClient.invalidateQueries({ queryKey: purchaseOrderKeys.all })
    },
  })
}

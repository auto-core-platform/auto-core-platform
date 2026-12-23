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
export function usePartsShortages(enabled = true, refetchInterval?: number) {
  return useQuery<PartsShortage[]>({
    queryKey: partsShortageKeys.all,
    enabled,
    refetchInterval,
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
  /** Null when the vehicle make is not linked to a brand; the API then accepts no brand. */
  vehicleMakeBrandId: number | null
  vendorId: string
  lines: ShortageOrderLine[]
}

async function postJson<T>(url: string, body: unknown, fallback: string): Promise<T> {
  const response = await fetchWithAuth(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!response.ok) throw await parseHttpError(response, fallback)
  return (await response.json()) as T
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
      return postJson<PurchaseOrder>(
        `${REQUISITIONS_API}/order`,
        {
          ...(vehicleMakeBrandId === null ? {} : { vehicleMakeBrandId }),
          vendorId,
          items: lines.map(({ shortage, unitCost }) => ({
            workshopTaskLineItemId: shortage.workshopTaskLineItemId,
            quantity: Number(shortage.shortageQuantity),
            unitCost,
          })),
        },
        i18n.t('finance:shortages.orderFailed'),
      )
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: partsShortageKeys.all })
      void queryClient.invalidateQueries({ queryKey: purchaseOrderKeys.all })
    },
  })
}

export type ReserveShortageInput = { workshopTaskLineItemId: string; quantity: number; locationId: string }

/** Reserves the whole shortage of one line from the bin the server named; the line leaves the queue (AUT-2763). */
export function useReserveShortage() {
  const queryClient = useQueryClient()
  return useMutation<unknown, Error, ReserveShortageInput>({
    mutationKey: [...partsShortageKeys.all, 'reserve'],
    mutationFn: (input) => postJson('/api/parts-reservations', input, i18n.t('finance:shortages.reserveFailed')),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: partsShortageKeys.all })
    },
  })
}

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
export function usePartsShortages(enabled = true, refetchInterval?: number, refetchOnMount?: 'always') {
  return useQuery<PartsShortage[]>({
    queryKey: partsShortageKeys.all,
    enabled,
    refetchInterval,
    refetchOnMount,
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
  vendorId: string
  /** Open draft of the vendor to extend; omitted creates a new order (AUT-2781). */
  purchaseOrderId?: string
  lines: ShortageOrderLine[]
  /** The user confirmed parts of a brand the vendor is not assigned (AUT-4351). */
  confirmOtherBrands?: boolean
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
 * Raises the requisitions and orders them from one vendor in a single request (AUT-2758, AUT-2781): when the order
 * is rejected nothing is kept, so the shortages stay in the queue for every session.
 */
export function useOrderShortages() {
  const queryClient = useQueryClient()
  return useMutation<PurchaseOrder, Error, ShortageOrderInput>({
    mutationKey: [...partsShortageKeys.all, 'order'],
    mutationFn: async ({ vendorId, purchaseOrderId, lines, confirmOtherBrands }) => {
      return postJson<PurchaseOrder>(
        `${REQUISITIONS_API}/order`,
        {
          vendorId,
          ...(purchaseOrderId ? { purchaseOrderId } : {}),
          confirmOtherBrands,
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

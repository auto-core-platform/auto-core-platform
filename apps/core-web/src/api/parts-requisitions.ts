import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { getErrorMessage, parseHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'
import type { PartsRequisition, PartsShortage, PurchaseOrder } from './types'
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
  /** A requisition a failed attempt already created; reused so a retry never reserves twice. */
  requisition?: PartsRequisition
}

/** Thrown when the requisition exists but the purchase order failed; carries the requisition for the retry. */
export class RequisitionOrderError extends Error {
  readonly requisition: PartsRequisition

  constructor(message: string, requisition: PartsRequisition) {
    super(message)
    this.requisition = requisition
  }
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

/** Reservation slice per workshop line of the requisition; the order payload needs the slice ids. */
export function reservationIdsByLine(requisition: PartsRequisition) {
  return new Map(requisition.lines.map((line) => [line.workshopTaskLineItemId, line.reservationId]))
}

/** Raises the requisition sheet for the chosen shortages, then orders it from one vendor (AUT-1575). */
export function useOrderShortages() {
  const queryClient = useQueryClient()
  return useMutation<PurchaseOrder, Error, ShortageOrderInput>({
    mutationKey: [...partsShortageKeys.all, 'order'],
    mutationFn: async ({ vehicleMakeBrandId, vendorId, lines, requisition }) => {
      const sheet =
        requisition ??
        (await postJson<PartsRequisition>(
          REQUISITIONS_API,
          {
            vehicleMakeBrandId,
            items: lines.map(({ shortage }) => ({
              workshopTaskLineItemId: shortage.workshopTaskLineItemId,
              quantity: Number(shortage.shortageQuantity),
            })),
          },
          i18n.t('finance:shortages.requisitionFailed'),
        ))
      const reservationIds = reservationIdsByLine(sheet)
      try {
        return await postJson<PurchaseOrder>(
          `${REQUISITIONS_API}/${sheet.id}/create-purchase-order`,
          {
            vendorId,
            items: lines.map(({ shortage, unitCost }) => ({
              reservationId: reservationIds.get(shortage.workshopTaskLineItemId),
              unitCost,
            })),
          },
          i18n.t('finance:shortages.orderFailed'),
        )
      } catch (error) {
        throw new RequisitionOrderError(getErrorMessage(error, i18n.t('finance:shortages.orderFailed')), sheet)
      }
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: partsShortageKeys.all })
      void queryClient.invalidateQueries({ queryKey: purchaseOrderKeys.all })
    },
  })
}

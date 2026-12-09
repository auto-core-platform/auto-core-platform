import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { getErrorMessage, getHttpErrorStatus, parseHttpError } from '@/lib/error-utils'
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
  /** First attempt: the chosen lines. Raises the requisition. */
  lines?: ShortageOrderLine[]
  /** Retry: a requisition a failed attempt already raised, with the costs confirmed then. */
  pending?: { requisition: PartsRequisition; unitCostByLine: Record<string, number> }
}

/** Thrown when the requisition exists but the purchase order failed; carries what a retry needs. */
export class RequisitionOrderError extends Error {
  readonly requisition: PartsRequisition
  readonly unitCostByLine: Record<string, number>
  /** HTTP status of the failed order step; 404, 409 and 422 mean the requisition can never be ordered. */
  readonly status: number | null

  constructor(
    message: string,
    requisition: PartsRequisition,
    unitCostByLine: Record<string, number>,
    status: number | null = null,
  ) {
    super(message)
    this.status = status
    this.requisition = requisition
    this.unitCostByLine = unitCostByLine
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

/** Raises the requisition sheet for the chosen shortages, then orders it from one vendor (AUT-1575). */
export function useOrderShortages() {
  const queryClient = useQueryClient()
  return useMutation<PurchaseOrder, Error, ShortageOrderInput>({
    mutationKey: [...partsShortageKeys.all, 'order'],
    mutationFn: async ({ vehicleMakeBrandId, vendorId, lines = [], pending }) => {
      const sheet =
        pending?.requisition ??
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
      const unitCostByLine =
        pending?.unitCostByLine ??
        Object.fromEntries(lines.map(({ shortage, unitCost }) => [shortage.workshopTaskLineItemId, unitCost]))
      try {
        return await postJson<PurchaseOrder>(
          `${REQUISITIONS_API}/${sheet.id}/create-purchase-order`,
          {
            vendorId,
            // Always the requisition's own slices and the costs stored with it, never the current queue.
            items: sheet.lines.map((line) => ({
              reservationId: line.reservationId,
              unitCost: unitCostByLine[line.workshopTaskLineItemId],
            })),
          },
          i18n.t('finance:shortages.orderFailed'),
        )
      } catch (error) {
        throw new RequisitionOrderError(
          getErrorMessage(error, i18n.t('finance:shortages.orderFailed')),
          sheet,
          unitCostByLine,
          getHttpErrorStatus(error),
        )
      }
    },
    onSettled: (_data, error) => {
      // A raised requisition hides its lines from the queue; keep them listed so the order can be retried.
      if (!(error instanceof RequisitionOrderError)) {
        void queryClient.invalidateQueries({ queryKey: partsShortageKeys.all })
      }
      void queryClient.invalidateQueries({ queryKey: purchaseOrderKeys.all })
    },
  })
}

/** The reservation is already released, consumed or gone: releasing it again has nothing left to do. */
const RELEASE_DONE_STATUSES: ReadonlySet<number> = new Set([404, 409, 422])

/**
 * Releases the open reservations of a requisition that will not be ordered, so its lines return to the queue.
 * Stops at the first real failure and keeps the rest releasable for a repeat (AUT-1575).
 */
export function useReleaseRequisitionReservations() {
  const queryClient = useQueryClient()
  return useMutation<void, Error, PartsRequisition>({
    mutationKey: [...partsShortageKeys.all, 'release'],
    mutationFn: async (requisition) => {
      for (const line of requisition.lines) {
        try {
          await postJson<unknown>(
            `/api/parts-reservations/${line.reservationId}/release`,
            {},
            i18n.t('finance:shortages.discardFailed'),
          )
        } catch (error) {
          const status = getHttpErrorStatus(error)
          if (status === null || !RELEASE_DONE_STATUSES.has(status)) throw error
        }
      }
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: partsShortageKeys.all })
    },
  })
}

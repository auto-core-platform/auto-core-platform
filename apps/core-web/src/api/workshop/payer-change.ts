import { useMutation, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { i18n } from '@/lib/i18n'
import { fetchWithAuth } from '../client'
import type { components } from '../generated/openapi'
import type { CostBearer } from '../types'
import { workshopKeys } from './keys'
import { normalizeOrder } from './normalize-order'
import { WORKSHOP_API, parseErrorResponse } from './request'

export type PayerChangePreview = components['schemas']['WorkshopPayerChangePreviewDto']
export type PayerPriceLine = components['schemas']['WorkshopPayerPriceLineDto']
export type PriceDecision = components['schemas']['WorkshopPriceDecisionDto']

export type PayerChangeTarget = {
  costBearer?: CostBearer
  payerCustomerId?: string | null
}

type TaskRef = { orderId: string; taskId: string }

const taskUrl = ({ orderId, taskId }: TaskRef) => `${WORKSHOP_API}/orders/${orderId}/tasks/${taskId}/payer-change`

async function post(url: string, body: object, failure: string) {
  const response = await fetchWithAuth(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!response.ok) throw await parseErrorResponse(response, failure)
  return response.json()
}

/** Everything a payer change or its undo moves: lines, totals, who is billed and the history. */
export function reloadAfterPayerChange(queryClient: QueryClient, orderId: string) {
  void queryClient.invalidateQueries({ queryKey: workshopKeys.order(orderId) })
  void queryClient.invalidateQueries({ queryKey: workshopKeys.orders() })
  void queryClient.invalidateQueries({ queryKey: workshopKeys.orderCostBearers(orderId) })
  return queryClient.invalidateQueries({ queryKey: workshopKeys.detail(orderId) })
}

export const usePayerChangePreview = () =>
  useMutation({
    mutationKey: ['workshop', 'task', 'payer-change-preview'],
    mutationFn: ({ orderId, taskId, ...target }: TaskRef & PayerChangeTarget) =>
      post(
        `${taskUrl({ orderId, taskId })}/preview`,
        target,
        i18n.t('workshop:payerPrices.previewFailed'),
      ) as Promise<PayerChangePreview>,
  })

/** AUT-4749: "Rückgängig" of one payer change. */
export const useUndoPayerChange = () => {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['workshop', 'task', 'payer-change-undo'],
    mutationFn: async ({ changeId, ...task }: TaskRef & { changeId: string }) =>
      normalizeOrder(await post(`${taskUrl(task)}/undo`, { changeId }, i18n.t('workshop:payerPrices.undoFailed'))),
    onSettled: (_order, _error, { orderId }) => reloadAfterPayerChange(queryClient, orderId),
  })
}

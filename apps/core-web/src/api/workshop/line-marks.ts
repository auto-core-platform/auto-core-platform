import { useMutation, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { i18n } from '@/lib/i18n'
import { fetchWithAuth } from '../client'
import type { WorkshopOrder } from '../types'
import { workshopEstimateKeys } from '../workshop-estimates'
import { workshopKeys } from './keys'
import { normalizeOrder } from './normalize-order'
import { WORKSHOP_API, parseErrorResponse } from './request'

type LineTarget = { orderId: string; taskId: string; lineId: string }

type FreeInput = LineTarget & { freeOfCharge: boolean }
type FitmentInput = LineTarget & { itemNo: string }

/** AUT-4775: both marks answer with the whole order. */
async function readOrder(response: Response): Promise<WorkshopOrder> {
  if (!response.ok) throw await parseErrorResponse(response, i18n.t('workshop:taskLineItems.toast.updateFailed'))
  return normalizeOrder(await response.json())
}

const post = (body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
})

/** The estimate then has other send blockers. Also after a refusal: the page then shows what changed meanwhile. */
function markCallbacks(queryClient: QueryClient) {
  return {
    onSuccess: (order: WorkshopOrder) => queryClient.setQueryData(workshopKeys.order(order.id), order),
    onSettled: (_order: unknown, _error: unknown, { orderId }: LineTarget) =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: workshopKeys.order(orderId) }),
        queryClient.invalidateQueries({ queryKey: workshopKeys.orders() }),
        queryClient.invalidateQueries({ queryKey: workshopEstimateKeys.order(orderId) }),
      ]),
  }
}

export function useSetWorkshopLineFree() {
  const queryClient = useQueryClient()
  return useMutation({
    // The key of line saves: sending the estimate waits for it.
    mutationKey: workshopKeys.taskLineItemsSave(),
    mutationFn: async ({ orderId, taskId, lineId, freeOfCharge }: FreeInput) =>
      readOrder(
        await fetchWithAuth(
          `${WORKSHOP_API}/orders/${orderId}/tasks/${taskId}/line-items/${lineId}/free-of-charge`,
          post({ freeOfCharge }),
        ),
      ),
    ...markCallbacks(queryClient),
  })
}

export function useConfirmWorkshopLineFitment() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: workshopKeys.taskLineItemsSave(),
    mutationFn: async ({ orderId, taskId, lineId, itemNo }: FitmentInput) =>
      readOrder(
        await fetchWithAuth(
          `${WORKSHOP_API}/orders/${orderId}/tasks/${taskId}/line-items/${lineId}/fitment-check`,
          post({ itemNo }),
        ),
      ),
    ...markCallbacks(queryClient),
  })
}

import { useMutation, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { i18n } from '@/lib/i18n'
import { fetchWithAuth } from '../client'
import type { WorkshopOrder } from '../types'
import { workshopEstimateKeys } from '../workshop-estimates'
import { workshopKeys } from './keys'
import { normalizeOrder } from './normalize-order'
import { WORKSHOP_API, parseErrorResponse } from './request'

type LineTarget = { orderId: string; taskId: string; lineId: string }

/** AUT-4775: both marks answer with the whole order; the estimate then has other send blockers. */
function useLineMarkMutation<Input extends LineTarget>(action: string, body: (input: Input) => unknown) {
  const queryClient = useQueryClient()
  return useMutation({
    // The key of line saves: sending the estimate waits for it.
    mutationKey: workshopKeys.taskLineItemsSave(),
    mutationFn: async (input: Input): Promise<WorkshopOrder> => {
      const { orderId, taskId, lineId } = input
      const response = await fetchWithAuth(`${WORKSHOP_API}/orders/${orderId}/tasks/${taskId}/line-items/${lineId}/${action}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body(input)),
      })
      if (!response.ok) throw await parseErrorResponse(response, i18n.t('workshop:taskLineItems.toast.updateFailed'))
      return normalizeOrder(await response.json())
    },
    onSuccess: (order) => queryClient.setQueryData(workshopKeys.order(order.id), order),
    // Also after a refusal: the page then shows what changed meanwhile.
    onSettled: (_order, _error, { orderId }) => refresh(queryClient, orderId),
  })
}

const refresh = (queryClient: QueryClient, orderId: string) =>
  Promise.all([
    queryClient.invalidateQueries({ queryKey: workshopKeys.order(orderId) }),
    queryClient.invalidateQueries({ queryKey: workshopKeys.orders() }),
    queryClient.invalidateQueries({ queryKey: workshopEstimateKeys.order(orderId) }),
  ])

export const useSetWorkshopLineFree = () =>
  useLineMarkMutation<LineTarget & { freeOfCharge: boolean }>('free-of-charge', ({ freeOfCharge }) => ({ freeOfCharge }))

export const useConfirmWorkshopLineFitment = () =>
  useLineMarkMutation<LineTarget & { itemNo: string }>('fitment-check', ({ itemNo }) => ({ itemNo }))

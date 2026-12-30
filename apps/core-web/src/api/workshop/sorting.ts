import { useMutation, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { i18n } from '@/lib/i18n'
import { fetchWithAuth } from '../client'
import type { WorkshopOrder } from '../types'
import { workshopKeys } from './keys'
import { normalizeOrder } from './normalize-order'
import { WORKSHOP_API, parseErrorResponse } from './request'

/** AUT-4061: change of order and copies answer with the whole order, which replaces the shown one. */
async function readOrder(response: Response): Promise<WorkshopOrder> {
  if (!response.ok) throw await parseErrorResponse(response, i18n.t('workshop:sort.failed'))
  return normalizeOrder(await response.json())
}

const showOrder = (queryClient: QueryClient) => ({
  onSuccess: (order: WorkshopOrder) => {
    queryClient.setQueryData(workshopKeys.order(order.id), order)
  },
  // Also after a refusal: the page then shows what changed meanwhile.
  onSettled: (_order: unknown, _error: unknown, { orderId }: { orderId: string }) => {
    void queryClient.invalidateQueries({ queryKey: workshopKeys.order(orderId) })
    void queryClient.invalidateQueries({ queryKey: workshopKeys.orders() })
  },
})

const patchJson = (body: unknown) => ({
  method: 'PATCH',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
})

export function useReorderWorkshopTasks() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...workshopKeys.all, 'task-order'],
    mutationFn: async ({ orderId, taskIds }: { orderId: string; taskIds: string[] }) =>
      readOrder(await fetchWithAuth(`${WORKSHOP_API}/orders/${orderId}/task-order`, patchJson({ taskIds }))),
    ...showOrder(queryClient),
  })
}

export function useReorderWorkshopTaskLines() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...workshopKeys.all, 'line-order'],
    mutationFn: async ({ orderId, taskId, lineIds }: { orderId: string; taskId: string; lineIds: string[] }) =>
      readOrder(await fetchWithAuth(`${WORKSHOP_API}/orders/${orderId}/tasks/${taskId}/line-order`, patchJson({ lineIds }))),
    ...showOrder(queryClient),
  })
}

export function useCopyWorkshopTaskLine() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...workshopKeys.all, 'line-copy'],
    mutationFn: async ({ orderId, taskId, lineId }: { orderId: string; taskId: string; lineId: string }) =>
      readOrder(await fetchWithAuth(`${WORKSHOP_API}/orders/${orderId}/tasks/${taskId}/line-items/${lineId}/copy`, { method: 'POST' })),
    ...showOrder(queryClient),
  })
}

import { useMutation, useQuery } from '@tanstack/react-query'
import { applyChecklistEdits, revertChecklistEdits } from '@/api/inspection-checklist-patch'
import { optimisticMutationOptions } from '@/lib/optimistic-mutation'
import { fetchWithAuth } from '../client'
import { workshopKeys } from './keys'
import { WORKSHOP_API, parseErrorResponse } from './request'

export interface WorkshopTaskChecklist {
  id: string
  title: string
  items: Array<{
    id: string
    label_snapshot: string
    passed: boolean | null
    notes: string | null
  }>
}

export function useWorkshopTaskChecklist(orderId: string, taskId: string) {
  return useQuery<WorkshopTaskChecklist>({
    queryKey: workshopKeys.taskChecklist(orderId, taskId),
    queryFn: async () => {
      const response = await fetchWithAuth(
        `${WORKSHOP_API}/orders/${orderId}/tasks/${taskId}/checklist`,
      )
      if (!response.ok) throw await parseErrorResponse(response, 'Failed to load checklist')
      return response.json()
    },
    enabled: Boolean(orderId && taskId),
  })
}

type UpdateWorkshopTaskChecklistVariables = {
  orderId: string
  taskId: string
  items: Array<{ id: string; passed?: boolean | null; notes?: string | null }>
}

const updateWorkshopTaskChecklistOptimistic = optimisticMutationOptions<
  WorkshopTaskChecklist,
  UpdateWorkshopTaskChecklistVariables
>({
  // Not prefixed by the query key on purpose: it still starts with [workshop], which realtime invalidates, so echo deferral works.
  mutationKey: [...workshopKeys.all, 'taskChecklist', 'update'],
  queryKey: ({ orderId, taskId }) => workshopKeys.taskChecklist(orderId, taskId),
  entityId: ({ items }) => items.map((item) => item.id).join(','),
  apply: (checklist, { items }) => applyChecklistEdits(checklist, items),
  revert: (checklist, { items }, snapshot) => revertChecklistEdits(checklist, items, snapshot),
})

export function useUpdateWorkshopTaskChecklist() {
  return useMutation({
    ...updateWorkshopTaskChecklistOptimistic,
    mutationFn: async (payload: UpdateWorkshopTaskChecklistVariables) => {
      const response = await fetchWithAuth(
        `${WORKSHOP_API}/orders/${payload.orderId}/tasks/${payload.taskId}/checklist`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ items: payload.items }),
        },
      )
      if (!response.ok) throw await parseErrorResponse(response, 'Failed to save checklist')
      return response.json() as Promise<WorkshopTaskChecklist>
    },
  })
}

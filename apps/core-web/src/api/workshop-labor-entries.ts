import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { parseHttpError } from '@/lib/error-utils'
import { fetchWithAuth } from './client'
import type { components } from './generated/openapi'
import { workshopKeys } from './workshop'

export type WorkshopLaborEntry = components['schemas']['WorkshopLaborEntryDto']
export type CorrectWorkshopLaborEntryPayload = components['schemas']['CorrectWorkshopLaborEntryDto']

const taskPath = (orderId: string, taskId: string) => `/api/workshop/orders/${orderId}/tasks/${taskId}/labor-entries`
const laborEntriesKey = (orderId: string, taskId: string) => [...workshopKeys.all, 'taskLaborEntries', orderId, taskId] as const

/** Clocked time entries of one task for the office, each flagged when outside the attendance (AUT-3001). */
export function useWorkshopTaskLaborEntries(orderId: string, taskId: string) {
  return useQuery<WorkshopLaborEntry[]>({
    queryKey: laborEntriesKey(orderId, taskId),
    queryFn: async () => {
      const response = await fetchWithAuth(taskPath(orderId, taskId))
      if (!response.ok) throw await parseHttpError(response, 'Failed to load clocked time')
      return response.json()
    },
    enabled: Boolean(orderId && taskId),
  })
}

type CorrectVariables = { orderId: string; taskId: string; entryId: string; payload: CorrectWorkshopLaborEntryPayload }

/** Corrects one clocked entry with a reason; the order is reloaded because its actual hours change. */
export function useCorrectWorkshopTaskLaborEntry() {
  const queryClient = useQueryClient()
  return useMutation<WorkshopLaborEntry, Error, CorrectVariables>({
    mutationKey: [...workshopKeys.all, 'taskLaborEntries', 'correct'],
    mutationFn: async ({ orderId, taskId, entryId, payload }) => {
      const response = await fetchWithAuth(`${taskPath(orderId, taskId)}/${entryId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      if (!response.ok) throw await parseHttpError(response, 'Failed to correct clocked time')
      return response.json()
    },
    onSuccess: (_entry, { orderId, taskId }) =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: laborEntriesKey(orderId, taskId) }),
        queryClient.invalidateQueries({ queryKey: workshopKeys.detail(orderId) }),
      ]),
  })
}

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { parseHttpError } from '@/lib/error-utils'
import { fetchWithAuth } from './client'
import type { components } from './generated/openapi'
// From the key file itself: tests that mock `@/api/workshop` keep the real keys.
import { workshopKeys } from './workshop/keys'

export type IntakeUndoStatus = components['schemas']['WorkshopIntakeUndoStatusDto']
export type IntakeUndoSlot = components['schemas']['UndoIntakeSlotDto']

const url = (orderId: string) => `/api/workshop/orders/${orderId}/intake-undo`

/** Whether the intake of an appointment can be taken back, and why not (AUT-3915). */
export const useIntakeUndoStatus = (orderId: string, enabled: boolean) =>
  useQuery<IntakeUndoStatus>({
    queryKey: workshopKeys.intakeUndo(orderId),
    queryFn: async () => {
      const response = await fetchWithAuth(url(orderId))
      if (!response.ok) throw await parseHttpError(response)
      return response.json()
    },
    enabled,
    // Started work or a signature lock it: never offer from an old answer.
    gcTime: 0,
  })

export function useUndoIntake() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['workshop', 'order', 'intake-undo'],
    mutationFn: async ({ orderId, slot }: { orderId: string; slot?: IntakeUndoSlot }) => {
      const response = await fetchWithAuth(url(orderId), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(slot ? { slot } : {}),
      })
      if (!response.ok) throw await parseHttpError(response)
    },
    // The order, the planner, the board and the day lists all show the status.
    onSettled: () => queryClient.invalidateQueries({ queryKey: workshopKeys.all }),
  })
}

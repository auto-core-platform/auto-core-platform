import { useMutation, useQueryClient } from '@tanstack/react-query'
import { i18n } from '@/lib/i18n'
import { fetchWithAuth } from './client'
import type { components } from './generated/openapi'
import { partsShortageKeys } from './parts-requisitions'
import { workshopKeys } from './workshop/keys'
import { WORKSHOP_API, parseErrorResponse } from './workshop/request'

export type PickNotFoundResult = components['schemas']['PickNotFoundResponseDto']

/** "Nicht gefunden" (AUT-4108): the bin holds less than the system says. */
export function useReportPickNotFound(orderId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['workshop', 'pick-line', 'not-found'],
    mutationFn: async ({ lineId, ...body }: { lineId: string; locationId: string; countedQuantity: number }) => {
      const response = await fetchWithAuth(
        `${WORKSHOP_API}/orders/${orderId}/pick-lines/${lineId}/not-found`,
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) },
      )
      if (!response.ok) throw await parseErrorResponse(response, i18n.t('workshop:pick.notFound.failed'))
      return (await response.json()) as PickNotFoundResult
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: workshopKeys.detail(orderId) })
      void queryClient.invalidateQueries({ queryKey: workshopKeys.pickAvailability(orderId) })
      void queryClient.invalidateQueries({ queryKey: workshopKeys.pickList() })
      void queryClient.invalidateQueries({ queryKey: partsShortageKeys.all })
    },
  })
}

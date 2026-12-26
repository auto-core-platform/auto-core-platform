import { useMutation, useQueryClient } from '@tanstack/react-query'
import { parseHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'
import { fetchWithAuth } from './client'
import type { components } from './generated/openapi'
import { workshopKeys } from './workshop'

type Target = { orderId: string; taskId: string; lineItemId: string }
export type CoreLineKind = components['schemas']['AddWorkshopCoreLineDto']['kind']

function lineUrl({ orderId, taskId, lineItemId }: Target, suffix: string) {
  return `/api/workshop/orders/${encodeURIComponent(orderId)}/tasks/${encodeURIComponent(taskId)}/line-items/${encodeURIComponent(lineItemId)}/${suffix}`
}

function useCoreLineMutation<T extends Target>(method: 'POST' | 'PATCH', suffix: string, body: (input: T) => object) {
  const queryClient = useQueryClient()
  return useMutation<unknown, Error, T>({
    mutationKey: ['workshop', 'core-line', suffix],
    mutationFn: async (input) => {
      const response = await fetchWithAuth(lineUrl(input, suffix), {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body(input)),
      })
      if (!response.ok) throw await parseHttpError(response, i18n.t('workshop:coreLines.failed'))
      return response.json()
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: workshopKeys.orders() })
      void queryClient.invalidateQueries({ queryKey: workshopKeys.details() })
    },
  })
}

/** AUT-644: a core charge, battery deposit or AT core value line linked to a part line. */
export function useAddWorkshopCoreLine() {
  return useCoreLineMutation<Target & { kind: CoreLineKind; amountNet?: number }>('POST', 'core-lines', ({ kind, amountNet }) => ({
    kind,
    ...(amountNet === undefined ? {} : { amountNet }),
  }))
}

/** DE: the actual net core value of an exchange part; null returns to 10 % of the list price. */
export function useSetWorkshopCoreValue() {
  return useCoreLineMutation<Target & { coreValueNet: number | null }>('PATCH', 'core-value', ({ coreValueNet }) => ({ coreValueNet }))
}

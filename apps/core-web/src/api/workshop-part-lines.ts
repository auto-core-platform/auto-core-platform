import { useMutation, useQueryClient } from '@tanstack/react-query'
import { parseHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'
import { fetchWithAuth } from './client'
import { workshopKeys } from './workshop'

type PartLineTarget = { orderId: string; taskId: string; lineItemId: string }

function useRefreshAfterPartLineChange() {
  const queryClient = useQueryClient()
  return () => {
    void queryClient.invalidateQueries({ queryKey: workshopKeys.orders() })
    void queryClient.invalidateQueries({ queryKey: workshopKeys.details() })
    void queryClient.invalidateQueries({ queryKey: workshopKeys.pickList() })
    void queryClient.invalidateQueries({ queryKey: workshopKeys.partRequests() })
  }
}

/** Back-office issue: books the staged quantity of a part line out of the job tote (AUT-2404). */
export function useIssueWorkshopPartLine() {
  const refresh = useRefreshAfterPartLineChange()
  return useMutation<unknown, Error, PartLineTarget>({
    mutationKey: ['workshop', 'part-line', 'issue'],
    mutationFn: async ({ orderId, taskId, lineItemId }) => {
      const response = await fetchWithAuth(
        `/api/workshop/orders/${encodeURIComponent(orderId)}/tasks/${encodeURIComponent(taskId)}/line-items/${encodeURIComponent(lineItemId)}/issue`,
        { method: 'POST' },
      )
      if (!response.ok) throw await parseHttpError(response, i18n.t('workshop:partBlockers.issueFailed'))
      return response.json()
    },
    onSuccess: refresh,
  })
}

/**
 * Takes back the latest issue: a counter-booking on the server, never a second one (AUT-2708). Only a part issued before
 * the cutover needs `returnLocationId`; the server asks for it (AUT-631).
 */
export function useUndoIssueWorkshopPartLine() {
  const refresh = useRefreshAfterPartLineChange()
  return useMutation<unknown, Error, PartLineTarget & { returnLocationId?: string }>({
    mutationKey: ['workshop', 'part-line', 'undo-issue'],
    mutationFn: async ({ orderId, taskId, lineItemId, returnLocationId }) => {
      const response = await fetchWithAuth(
        `/api/workshop/orders/${encodeURIComponent(orderId)}/tasks/${encodeURIComponent(taskId)}/line-items/${encodeURIComponent(lineItemId)}/undo-issue`,
        returnLocationId
          ? {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ returnLocationId }),
            }
          : { method: 'POST' },
      )
      if (!response.ok) throw await parseHttpError(response, i18n.t('workshop:partBlockers.undoFailed'))
      return response.json()
    },
    onSuccess: refresh,
  })
}

type ReturnStagedPartLineTarget = PartLineTarget & {
  returnLocationId: string
  quantity?: number
  stillNeeded: boolean
}

/** Returns full or partial staged quantity of a part line back to a storage bin (AUT-3125). */
export function useReturnStagedWorkshopPartLine() {
  const refresh = useRefreshAfterPartLineChange()
  return useMutation<unknown, Error, ReturnStagedPartLineTarget>({
    mutationKey: ['workshop', 'part-line', 'return-staged'],
    mutationFn: async ({ orderId, taskId, lineItemId, returnLocationId, quantity, stillNeeded }) => {
      const response = await fetchWithAuth(
        `/api/workshop/orders/${encodeURIComponent(orderId)}/tasks/${encodeURIComponent(taskId)}/line-items/${encodeURIComponent(lineItemId)}/return-staged`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            returnLocationId,
            stillNeeded,
            ...(quantity !== undefined ? { quantity } : {}),
          }),
        },
      )
      if (!response.ok) throw await parseHttpError(response, i18n.t('workshop:partBlockers.returnFailed'))
      return response.json()
    },
    // Also after a refusal: the staged quantity on screen is then likely stale.
    onSettled: refresh,
  })
}

/** `issuedQuantity` is the one the user saw; the server refuses when it has changed. */
export type ReduceIssuedPartLineInput = {
  lineItemId: string
  quantity: number
  issuedQuantity: number
  returnLocationId: string
}

/** Lowers the quantity of an issued part line and books the difference back into a bin (AUT-4827). */
export function useReduceIssuedWorkshopPartLine() {
  const refresh = useRefreshAfterPartLineChange()
  return useMutation<unknown, Error, Omit<PartLineTarget, 'lineItemId'> & ReduceIssuedPartLineInput>({
    mutationKey: ['workshop', 'part-line', 'reduce-issued'],
    mutationFn: async ({ orderId, taskId, lineItemId, quantity, issuedQuantity, returnLocationId }) => {
      const response = await fetchWithAuth(
        `/api/workshop/orders/${encodeURIComponent(orderId)}/tasks/${encodeURIComponent(taskId)}/line-items/${encodeURIComponent(lineItemId)}/reduce-issued`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ quantity, issuedQuantity, returnLocationId }),
        },
      )
      if (!response.ok) throw await parseHttpError(response, i18n.t('workshop:partBlockers.returnDialog.reduceFailed'))
      return response.json()
    },
    // Also after a refusal: the issued quantity on screen is then likely stale.
    onSettled: refresh,
  })
}

/** Back-office cancel of an open free-text part request (AUT-2506). */
export function useCancelWorkshopPartRequest() {
  const refresh = useRefreshAfterPartLineChange()
  return useMutation<unknown, Error, { lineItemId: string }>({
    mutationKey: ['workshop', 'part-line', 'cancel'],
    mutationFn: async ({ lineItemId }) => {
      const response = await fetchWithAuth(`/api/workshop/part-requests/${encodeURIComponent(lineItemId)}/cancel`, {
        method: 'POST',
      })
      if (!response.ok) throw await parseHttpError(response, i18n.t('workshop:partBlockers.cancelFailed'))
      return response.json()
    },
    onSuccess: refresh,
  })
}

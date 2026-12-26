import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'

import { useScopeContextDigest } from '@/auth/use-scope-context-digest'
import { i18n } from '@/lib/i18n'
import { getErrorMessage, throwHttpError } from '@/lib/error-utils'
import { fetchWithAuth } from './client'
import type { components } from './generated/openapi'
import { refreshAfterBankBatch } from './useBankReconciliation'

export type BankCollectiveOptions = components['schemas']['BankCollectiveOptionsDto']
export type BankCollectiveRequest = components['schemas']['ConfirmBankCollectiveDto']

const collectiveKey = ['bank-reconciliation', 'collective'] as const

export function useBankCollectiveOptions(transactionId: string, vendorId: string | null) {
  const scopeDigest = useScopeContextDigest()
  return useQuery({
    queryKey: [...collectiveKey, transactionId, vendorId ?? 'suggested', scopeDigest ?? 'default'],
    // Amounts must be the current ones: a stale cache would only end in a refusal.
    staleTime: 0,
    gcTime: 0,
    queryFn: async ({ signal }) => {
      const query = vendorId ? `?${new URLSearchParams({ vendorId }).toString()}` : ''
      const response = await fetchWithAuth(
        `/api/bank-reconciliation/transactions/${transactionId}/collective${query}`,
        { signal },
      )
      if (!response.ok) await throwHttpError(response, i18n.t('finance:bankReconciliation.collective.loadFailed'))
      return (await response.json()) as BankCollectiveOptions
    },
  })
}

export function useConfirmBankCollective(transactionId: string, onBooked: () => void) {
  const queryClient = useQueryClient()
  const scopeDigest = useScopeContextDigest()
  return useMutation({
    mutationKey: ['bank-reconciliation', 'confirm-collective'],
    mutationFn: async (body: BankCollectiveRequest) => {
      const response = await fetchWithAuth(
        `/api/bank-reconciliation/transactions/${transactionId}/confirm-collective`,
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) },
      )
      if (!response.ok) await throwHttpError(response, i18n.t('finance:bankReconciliation.toast.confirmFailed'))
    },
    onSuccess: async () => {
      toast.success(i18n.t('finance:bankReconciliation.collective.booked'))
      onBooked()
      await refreshAfterBankBatch(queryClient, scopeDigest, [{ transactionId, refused: false }])
    },
    onError: async (error) => {
      toast.error(getErrorMessage(error, i18n.t('finance:bankReconciliation.toast.confirmFailed')))
      // Somebody else changed a bill or the line: show the current amounts.
      await queryClient.invalidateQueries({ queryKey: collectiveKey })
      await refreshAfterBankBatch(queryClient, scopeDigest, [{ transactionId, refused: true }])
    },
  })
}

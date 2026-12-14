import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useScopeContextDigest } from '@/auth/use-scope-context-digest'
import { getErrorMessageFromResponse, throwHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'
import { fetchWithAuth } from './client'
import type { components } from './generated/openapi'
import { bankReconciliationKeys, type ListBankTransactionsResponse } from './useBankReconciliation'

export type BankExportBatch = components['schemas']['BankExportBatchDto']
type BankExportBatchList = components['schemas']['ListBankExportBatchesResponseDto']

const accountingKeys = {
  exportsAll: () => [...bankReconciliationKeys.all, 'exports'] as const,
  exports: (scopeDigest: string | undefined, legalEntityId: string | null) =>
    [...bankReconciliationKeys.all, 'exports', legalEntityId ?? 'none', scopeDigest ?? 'default'] as const,
  followUp: (scopeDigest: string | undefined) =>
    [...bankReconciliationKeys.all, 'follow-up', scopeDigest ?? 'default'] as const,
}

async function readJson<T>(response: Response, fallback: string): Promise<T> {
  if (!response.ok) throw new Error(await getErrorMessageFromResponse(response, fallback))
  return (await response.json()) as T
}

export function useBankExportBatches(legalEntityId: string | null, enabled: boolean) {
  const scopeDigest = useScopeContextDigest()
  return useInfiniteQuery({
    queryKey: accountingKeys.exports(scopeDigest, legalEntityId),
    enabled: enabled && Boolean(legalEntityId),
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam, signal }) => {
      const params = new URLSearchParams({ legal_entity_id: legalEntityId ?? '', limit: '20' })
      if (pageParam) params.set('cursor', pageParam)
      const response = await fetchWithAuth(`/api/bank-reconciliation/exports?${params.toString()}`, { signal })
      return readJson<BankExportBatchList>(response, i18n.t('finance:bankReconciliation.accounting.loadFailed'))
    },
    getNextPageParam: (lastPage) => lastPage.meta.nextCursor ?? undefined,
  })
}

export function useCreateBankExport() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['bank-reconciliation', 'export'],
    mutationFn: async (legalEntityId: string) => {
      const response = await fetchWithAuth('/api/bank-reconciliation/exports', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ legal_entity_id: legalEntityId }),
      })
      if (!response.ok) await throwHttpError(response, i18n.t('finance:bankReconciliation.accounting.exportFailed'))
      return (await response.json()) as BankExportBatch
    },
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: accountingKeys.exportsAll() }),
  })
}

/** Fetches the stored file of a batch and hands it to the browser as a download. */
export async function downloadBankExportBatch(batch: Pick<BankExportBatch, 'id' | 'file_name'>) {
  const response = await fetchWithAuth(`/api/bank-reconciliation/exports/${batch.id}/download`)
  if (!response.ok) await throwHttpError(response, i18n.t('finance:bankReconciliation.accounting.downloadFailed'))
  const url = URL.createObjectURL(await response.blob())
  const link = document.createElement('a')
  link.href = url
  link.download = batch.file_name
  link.click()
  // Revoking right away can cancel the download in Firefox and Safari.
  setTimeout(() => URL.revokeObjectURL(url), 0)
}

export function useBankFollowUp(enabled: boolean) {
  const scopeDigest = useScopeContextDigest()
  return useInfiniteQuery({
    queryKey: accountingKeys.followUp(scopeDigest),
    enabled,
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam, signal }) => {
      const params = new URLSearchParams({ followUp: 'true', limit: '50' })
      if (pageParam) params.set('cursor', pageParam)
      const response = await fetchWithAuth(`/api/bank-reconciliation/transactions?${params.toString()}`, { signal })
      return readJson<ListBankTransactionsResponse>(response, i18n.t('finance:bankReconciliation.accounting.loadFailed'))
    },
    getNextPageParam: (lastPage) => lastPage.meta.nextCursor ?? undefined,
  })
}

export function useMarkBankFollowUpHandled() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['bank-reconciliation', 'follow-up-handled'],
    mutationFn: async (input: { transactionId: string; note: string }) => {
      const response = await fetchWithAuth(
        `/api/bank-reconciliation/transactions/${input.transactionId}/accounting-handled`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ note: input.note }),
        },
      )
      if (!response.ok) await throwHttpError(response, i18n.t('finance:bankReconciliation.accounting.handledFailed'))
      return (await response.json()) as components['schemas']['BankFollowUpHandledDto']
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: bankReconciliationKeys.all }),
  })
}

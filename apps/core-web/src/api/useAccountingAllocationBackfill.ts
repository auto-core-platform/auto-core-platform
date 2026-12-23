import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { components } from '@/api/generated/openapi'
import { throwHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'
import { fetchWithAuth } from './client'
import { accountingExportKeys } from './useAccountingExports'

export type MissingAllocations = components['schemas']['MissingAllocationsDto']
export type AllocationBackfillLine = components['schemas']['AccountingAllocationBackfillLineDto']

const missingAllocationsUrl = (invoiceId: string) =>
  `/api/finance/accounting-export-readiness/invoices/${encodeURIComponent(invoiceId)}/missing-allocations`

/** Invoice lines without a frozen account, with the account the export profile suggests (AUT-2899). */
export function useMissingAllocations(invoiceId: string) {
  return useQuery<MissingAllocations>({
    queryKey: [...accountingExportKeys.all, 'missing-allocations', invoiceId],
    queryFn: async () => {
      const response = await fetchWithAuth(missingAllocationsUrl(invoiceId))
      if (!response.ok) await throwHttpError(response, i18n.t('common:apiErrors.accounting.readinessLoadFailed'))
      return response.json() as Promise<MissingAllocations>
    },
  })
}

export function useBackfillAllocations(invoiceId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['accountingExport', 'allocation', 'backfill'],
    mutationFn: async (lines: AllocationBackfillLine[]) => {
      const response = await fetchWithAuth(missingAllocationsUrl(invoiceId), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ lines }),
      })
      if (!response.ok) await throwHttpError(response, i18n.t('common:apiErrors.accounting.readinessLoadFailed'))
      return response.json() as Promise<MissingAllocations>
    },
    // Also after a refusal: another user may have added the account in the meantime.
    onSettled: () => queryClient.invalidateQueries({ queryKey: accountingExportKeys.all }),
  })
}

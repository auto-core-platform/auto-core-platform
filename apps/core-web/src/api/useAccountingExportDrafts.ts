import { useQuery } from '@tanstack/react-query'
import type { components } from '@/api/generated/openapi'
import { throwHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'
import { fetchWithAuth } from './client'
import { accountingExportKeys } from './useAccountingExports'

export type AccountingExportDraftCounts = components['schemas']['AccountingExportDraftCountsDto']

export type AccountingExportDraftRange = {
  legalEntityId: string
  /** `null` counts every draft up to `dateTo`; `''` is an unfinished input. */
  dateFrom: string | null
  dateTo: string
}

const accountingExportDraftKeys = {
  counts: (range: AccountingExportDraftRange) => [...accountingExportKeys.all, 'drafts', range] as const,
}

function isCompleteRange({ legalEntityId, dateFrom, dateTo }: AccountingExportDraftRange) {
  if (!legalEntityId || !dateTo || dateFrom === '') return false
  return dateFrom === null || dateFrom <= dateTo
}

export function useAccountingExportDrafts(range: AccountingExportDraftRange, allowed: boolean) {
  return useQuery<AccountingExportDraftCounts>({
    queryKey: accountingExportDraftKeys.counts(range),
    queryFn: async () => {
      const params = new URLSearchParams({ legalEntityId: range.legalEntityId, dateTo: range.dateTo })
      if (range.dateFrom) params.set('dateFrom', range.dateFrom)
      const response = await fetchWithAuth(`/api/finance/accounting-export-readiness/drafts?${params}`)
      if (!response.ok) await throwHttpError(response, i18n.t('common:apiErrors.accounting.readinessLoadFailed'))
      return response.json() as Promise<AccountingExportDraftCounts>
    },
    enabled: allowed && isCompleteRange(range),
    // A draft posted or issued elsewhere must not linger in the hint.
    staleTime: 0,
  })
}

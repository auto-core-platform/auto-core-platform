import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import type { paths } from './generated/openapi'
import { throwApiResponseError } from './api-error'
import { fetchWithAuth } from './client'
import { accountingExportKeys } from './useAccountingExports'
import { financeKeys } from './useFinance'
import { postingLockKeys } from './usePostingLock'

const PERIOD_UNLOCK_API = '/api/finance/period-unlock'

export type FiscalPeriodUnlockPreview =
  paths['/api/finance/period-unlock']['get']['responses']['200']['content']['application/json']
export type UnlockFiscalPeriodBody =
  paths['/api/finance/period-unlock']['post']['requestBody']['content']['application/json']

function unlockUrl(legalEntityId: string | undefined, newLockDate?: string | null) {
  const params = new URLSearchParams()
  if (legalEntityId) params.set('legal_entity_id', legalEntityId)
  if (newLockDate) params.set('new_lock_date', newLockDate)
  const query = params.toString()
  return query ? `${PERIOD_UNLOCK_API}?${query}` : PERIOD_UNLOCK_API
}

/** Current lock date and the exports of the period that `newLockDate` would reopen (null: remove the lock). */
export function useFiscalPeriodUnlockPreview(legalEntityId: string | undefined, newLockDate: string | null) {
  return useQuery<FiscalPeriodUnlockPreview>({
    queryKey: financeKeys.periodUnlock(legalEntityId, newLockDate),
    // Always read again: the warning must include exports made a moment ago.
    staleTime: 0,
    queryFn: async () => {
      const response = await fetchWithAuth(unlockUrl(legalEntityId, newLockDate))
      if (!response.ok) await throwApiResponseError(response, 'Failed to load the fiscal period')
      return response.json()
    },
  })
}

export function useUnlockFiscalPeriod(legalEntityId: string | undefined) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['finance', 'period-unlock'],
    mutationFn: async (body: UnlockFiscalPeriodBody) => {
      const response = await fetchWithAuth(unlockUrl(legalEntityId), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      if (!response.ok) await throwApiResponseError(response, 'Failed to unlock the fiscal period')
      return response.json()
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: financeKeys.all })
      queryClient.invalidateQueries({ queryKey: accountingExportKeys.all })
      queryClient.invalidateQueries({ queryKey: postingLockKeys.all })
    },
  })
}

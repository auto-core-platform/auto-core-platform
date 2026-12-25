import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { components } from './generated/openapi'
import { fetchWithAuth } from './client'
import { throwHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'

export type CashRegisterRecord = components['schemas']['CashRegisterDto']
type SiteCashRegisters = components['schemas']['SiteCashRegistersDto']

const cashRegisterKeys = {
  site: (siteId: string) => ['cash-registers', siteId] as const,
}

const path = (siteId: string) => `/api/sites/${siteId}/cash-registers`

export function useSiteCashRegisters(siteId: string | undefined) {
  return useQuery<SiteCashRegisters>({
    queryKey: cashRegisterKeys.site(siteId ?? ''),
    enabled: Boolean(siteId),
    queryFn: async () => {
      const response = await fetchWithAuth(path(siteId!))
      if (!response.ok) await throwHttpError(response, i18n.t('settings:cashRegisters.loadFailed'))
      return response.json()
    },
  })
}

export function useCreateCashRegister(siteId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['cash-registers', 'create'],
    mutationFn: async (name: string): Promise<CashRegisterRecord> => {
      const response = await fetchWithAuth(path(siteId), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name }),
      })
      if (!response.ok) await throwHttpError(response, i18n.t('settings:cashRegisters.createFailed'))
      return response.json()
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: cashRegisterKeys.site(siteId) })
    },
  })
}

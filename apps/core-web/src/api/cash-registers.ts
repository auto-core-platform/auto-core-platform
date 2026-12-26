import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { components } from './generated/openapi'
import { fetchWithAuth } from './client'
import { throwHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'

export type CashRegisterRecord = components['schemas']['CashRegisterDto']
type SiteCashRegisters = components['schemas']['SiteCashRegistersDto']
export type CashLimits = components['schemas']['CashLimitsDto']
export type CashRegisterUsers = components['schemas']['CashRegisterUsersDto']

const cashRegisterKeys = {
  all: ['cash-registers'] as const,
  site: (siteId: string) => ['cash-registers', siteId] as const,
  users: (siteId: string, registerId: string) => ['cash-registers', siteId, registerId, 'users'] as const,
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

async function putJson<T>(url: string, body: unknown, failed: string): Promise<T> {
  const response = await fetchWithAuth(url, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!response.ok) await throwHttpError(response, failed)
  return response.json()
}

export function useSetCashLimits(siteId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['cash-registers', 'limits'],
    mutationFn: (limits: CashLimits) =>
      putJson<CashLimits>(`${path(siteId)}/limits`, limits, i18n.t('settings:cashRegisters.limits.saveFailed')),
    // The limits belong to the company, so every site of it shows the new values.
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: cashRegisterKeys.all })
    },
  })
}

export function useCashRegisterUsers(siteId: string, registerId: string, enabled: boolean) {
  return useQuery<CashRegisterUsers>({
    queryKey: cashRegisterKeys.users(siteId, registerId),
    enabled,
    queryFn: async () => {
      const response = await fetchWithAuth(`${path(siteId)}/${registerId}/users`)
      if (!response.ok) await throwHttpError(response, i18n.t('settings:cashRegisters.users.loadFailed'))
      return response.json()
    },
  })
}

export function useSetCashRegisterUsers(siteId: string, registerId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['cash-registers', 'users'],
    mutationFn: (userIds: string[]) =>
      putJson<CashRegisterUsers>(
        `${path(siteId)}/${registerId}/users`,
        { userIds },
        i18n.t('settings:cashRegisters.users.saveFailed'),
      ),
    onSuccess: (saved) => {
      queryClient.setQueryData(cashRegisterKeys.users(siteId, registerId), saved)
    },
  })
}

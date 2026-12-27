import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { components } from './generated/openapi'
import { fetchWithAuth } from './client'
import { triggerBlobDownload } from '@/lib/download'
import { throwHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'

export type CashRegisterRecord = components['schemas']['CashRegisterDto']
export type RegisterReceipt = components['schemas']['RegisterReceiptDto']
export type FinanzOnlineUser = components['schemas']['FinanzOnlineUserDto']
export type TseTaxReport = components['schemas']['TseTaxReportDto']
type SiteCashRegisters = components['schemas']['SiteCashRegistersDto']
export type CashLimits = components['schemas']['CashLimitsDto']
export type CashRegisterUsers = components['schemas']['CashRegisterUsersDto']

const cashRegisterKeys = {
  all: ['cash-registers'] as const,
  site: (siteId: string) => ['cash-registers', siteId] as const,
  receipts: (siteId: string, registerId: string) => ['cash-registers', siteId, registerId, 'receipts'] as const,
  taxReport: (siteId: string) => ['cash-registers', siteId, 'tax-report'] as const,
  users: (siteId: string, registerId: string) => ['cash-registers', siteId, registerId, 'users'] as const,
}

const path = (siteId: string) => `/api/sites/${siteId}/cash-registers`

async function send<T>(url: string, method: 'POST' | 'PUT', fallback: string, body?: unknown): Promise<T> {
  const response = await fetchWithAuth(url, {
    method,
    ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  })
  if (!response.ok) await throwHttpError(response, fallback)
  return response.json()
}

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

/** Germany: what the dealer reports to the tax office (AUT-4687). */
export function useTseTaxReport(siteId: string, enabled: boolean) {
  return useQuery<TseTaxReport>({
    queryKey: cashRegisterKeys.taxReport(siteId),
    enabled,
    queryFn: async () => {
      const response = await fetchWithAuth(`${path(siteId)}/tax-report`)
      if (!response.ok) await throwHttpError(response, i18n.t('settings:cashRegisters.taxReport.loadFailed'))
      return response.json()
    },
  })
}

/** Refreshes the site's registers also after a failure: a provider step may already have happened. */
function useRefreshRegisters(siteId: string) {
  const queryClient = useQueryClient()
  return () => void queryClient.invalidateQueries({ queryKey: cashRegisterKeys.site(siteId) })
}

export function useCreateCashRegister(siteId: string) {
  const refresh = useRefreshRegisters(siteId)
  return useMutation({
    mutationKey: ['cash-registers', 'create'],
    mutationFn: (name: string) =>
      send<CashRegisterRecord>(path(siteId), 'POST', i18n.t('settings:cashRegisters.createFailed'), { name }),
    onSuccess: refresh,
  })
}

/** The variables hold the PIN: the mutation is dropped from the cache as soon as it is done. */
export function useSaveFinanzOnlineUser(siteId: string) {
  const refresh = useRefreshRegisters(siteId)
  return useMutation({
    mutationKey: ['cash-registers', 'finanzonline'],
    gcTime: 0,
    mutationFn: (user: FinanzOnlineUser) =>
      send<unknown>(`${path(siteId)}/finanzonline`, 'PUT', i18n.t('settings:cashRegisters.finanzOnline.failed'), user),
    onSuccess: refresh,
  })
}

export function useSetUpCashRegister(siteId: string) {
  const refresh = useRefreshRegisters(siteId)
  return useMutation({
    mutationKey: ['cash-registers', 'setup'],
    mutationFn: (registerId: string) =>
      send<CashRegisterRecord>(`${path(siteId)}/${registerId}/setup`, 'POST', i18n.t('settings:cashRegisters.setupFailed')),
    onSettled: refresh,
  })
}

export function useDecommissionCashRegister(siteId: string) {
  const refresh = useRefreshRegisters(siteId)
  return useMutation({
    mutationKey: ['cash-registers', 'decommission'],
    mutationFn: (registerId: string) =>
      send<CashRegisterRecord>(
        `${path(siteId)}/${registerId}/decommission`,
        'POST',
        i18n.t('settings:cashRegisters.decommissionFailed'),
      ),
    onSettled: refresh,
  })
}

/** AUT-4499, Austria: report an outage to FinanzOnline; without a time, through the provider. */
export function useReportRegisterOutage(siteId: string, registerId: string) {
  const refresh = useRefreshRegisters(siteId)
  return useMutation({
    mutationKey: ['cash-registers', 'outage-report'],
    mutationFn: (reportedAt?: string) =>
      send<components['schemas']['RegisterOutageReportResultDto']>(
        `${path(siteId)}/${registerId}/outage-report`,
        'POST',
        i18n.t('settings:cashRegisters.outage.failed'),
        reportedAt ? { reportedAt } : {},
      ),
    onSettled: refresh,
  })
}

export function useRegisterReceipts(siteId: string, registerId: string, enabled: boolean) {
  return useQuery<RegisterReceipt[]>({
    queryKey: cashRegisterKeys.receipts(siteId, registerId),
    enabled,
    queryFn: async () => {
      const response = await fetchWithAuth(`${path(siteId)}/${registerId}/receipts`)
      if (!response.ok) await throwHttpError(response, i18n.t('settings:cashRegisters.receipt.loadFailed'))
      return response.json()
    },
  })
}

export function useMarkReceiptPrinted(siteId: string, registerId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['cash-registers', 'receipt-printed'],
    mutationFn: (receiptId: string) =>
      send<RegisterReceipt>(
        `${path(siteId)}/${registerId}/receipts/${receiptId}/printed`,
        'POST',
        i18n.t('settings:cashRegisters.receipt.printFailed'),
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: cashRegisterKeys.receipts(siteId, registerId) })
    },
  })
}

export type RegisterExportPart = 'log' | 'receipts'

/** One of the two files for an auditor; the server names it. */
export function useDownloadRegisterExport(siteId: string, registerId: string) {
  return useMutation({
    mutationKey: ['cash-registers', 'data-export'],
    mutationFn: async (query: { from: string; to: string; part: RegisterExportPart }) => {
      const response = await fetchWithAuth(
        `${path(siteId)}/${registerId}/data-export?${new URLSearchParams(query).toString()}`,
      )
      if (!response.ok) await throwHttpError(response, i18n.t('settings:cashRegisters.export.failed'))
      const name = /filename="([^"]+)"/.exec(response.headers.get('Content-Disposition') ?? '')?.[1]
      triggerBlobDownload(await response.blob(), name ?? `${query.part}.json`)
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

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { components } from '@/api/generated/openapi'
import { throwHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'
import { fetchWithAuth } from './client'
import { accountingExportKeys } from './useAccountingExports'

const API = '/api/finance/accounting-export-not-exported'

export type NotExportedRow = components['schemas']['NotExportedRowDto']
export type NotExportedItem = components['schemas']['NotExportedItemDto']
export type NotExportedListItem = components['schemas']['NotExportedListItemDto']
export type NotExportedKind = NotExportedRow['kind']
export type NotExportedControlSum = components['schemas']['NotExportedControlSumDto']

export type NotExportedPeriod = { legalEntityId: string; dateFrom: string; dateTo: string }
export type NotExportedTarget = { legalEntityId: string; month: string; kind: NotExportedKind }

const keys = {
  all: [...accountingExportKeys.all, 'not-exported'] as const,
  summary: (period: NotExportedPeriod) => [...keys.all, 'summary', period] as const,
  controlSums: (period: NotExportedPeriod) => [...keys.all, 'control-sums', period] as const,
  items: (target: NotExportedTarget) => [...keys.all, 'items', target] as const,
}

async function request(url: string, init?: RequestInit): Promise<Response> {
  const response = await fetchWithAuth(url, init)
  if (!response.ok) await throwHttpError(response, i18n.t('common:apiErrors.accounting.readinessLoadFailed'))
  return response
}

export function useNotExportedSummary({ legalEntityId, dateFrom, dateTo }: NotExportedPeriod) {
  const period = { legalEntityId, dateFrom, dateTo }
  return useQuery<NotExportedRow[]>({
    queryKey: keys.summary(period),
    queryFn: async () => (await request(`${API}?${new URLSearchParams(period)}`)).json(),
    enabled: Boolean(legalEntityId && dateFrom && dateTo),
  })
}

/** Every item of the period in one request. */
export async function fetchNotExportedList({ legalEntityId, dateFrom, dateTo }: NotExportedPeriod): Promise<NotExportedListItem[]> {
  return (await request(`${API}/list?${new URLSearchParams({ legalEntityId, dateFrom, dateTo })}`)).json()
}

export async function fetchNotExportedControlSums({ legalEntityId, dateFrom, dateTo }: NotExportedPeriod): Promise<NotExportedControlSum[]> {
  return (await request(`${API}/control-sums?${new URLSearchParams({ legalEntityId, dateFrom, dateTo })}`)).json()
}

export function useNotExportedControlSums({ legalEntityId, dateFrom, dateTo }: NotExportedPeriod) {
  const period = { legalEntityId, dateFrom, dateTo }
  return useQuery<NotExportedControlSum[]>({
    queryKey: keys.controlSums(period),
    queryFn: () => fetchNotExportedControlSums(period),
    enabled: Boolean(legalEntityId && dateFrom && dateTo),
  })
}

export async function fetchNotExportedItems(target: NotExportedTarget): Promise<NotExportedItem[]> {
  const { legalEntityId, month, kind } = target
  return (await request(`${API}/items?${new URLSearchParams({ legalEntityId, month, kind })}`)).json()
}

export function useNotExportedItems(target: NotExportedTarget) {
  return useQuery<NotExportedItem[]>({
    queryKey: keys.items(target),
    queryFn: () => fetchNotExportedItems(target),
  })
}

/** Sets or removes "booked by hand" for one kind of one month. */
export function useSetNotExportedMark() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...keys.all, 'mark'],
    mutationFn: async ({ target, marked }: { target: NotExportedTarget; marked: boolean }) => {
      if (marked) {
        await request(`${API}/mark`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(target),
        })
        return
      }
      await request(`${API}/mark?${new URLSearchParams(target)}`, { method: 'DELETE' })
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: keys.all }),
  })
}

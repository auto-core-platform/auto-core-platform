import { keepPreviousData, useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import type { components } from '@/api/generated/openapi'
import { fetchWithAuth } from './client'
import { fetchJsonWithAuth, throwApiResponseError } from './api-error'
import { authSessionKeys } from './auth-session'
import { i18n } from '@/lib/i18n'
import { refreshInfiniteLists } from '@/lib/infinite-list-query'
import { getErrorCode, throwHttpError } from '@/lib/error-utils'
import { tyreMeasurementKeys } from './tyre-measurement-keys'
import { tyreOutboundKeys } from './tyre-outbound'
import { tyrePrepareKeys } from './tyre-prepare'
import { workshopKeys } from './workshop'
import type { CursorListQueryParams } from './cursor-list'
import { TYRE_STORAGE_QUERY_ROOT } from './tyre-storage-query-root'
import { readOffsetPage } from './cursor-recovery'
import { readScopedOffset, scopedOffsetKey } from './offset-scope-gate'

export type TyreSet = components['schemas']['TyreSetResponseDto']
export type TyreSetListResponse = {
  data: TyreSet[]
  meta?: components['schemas']['PaginationMetaDto']
}

export type TyreBinOccupancy = components['schemas']['TyreBinOccupancyResponseDto']
export type TyreBinOccupancyParams = { locationId: string; binLabel: string; excludeSetId?: string; movingSetId?: string }

export const tyreStorageKeys = {
  all: TYRE_STORAGE_QUERY_ROOT,
  lists: () => [...tyreStorageKeys.all, 'list'] as const,
  list: (params: Record<string, string | number | undefined>) =>
    [...tyreStorageKeys.lists(), params] as const,
  /** Cursor chain, separate from the offset list so a page refresh never restarts the other mode. */
  cursorLists: () => [...tyreStorageKeys.all, 'cursor'] as const,
  cursorList: (params: CursorListQueryParams) =>
    [...tyreStorageKeys.cursorLists(), params] as const,
  cappedCount: (filters: CursorListQueryParams) =>
    [...tyreStorageKeys.all, 'capped-count', filters] as const,
  detail: (id: string) => [...tyreStorageKeys.all, 'detail', id] as const,
  byCustomer: (customerId: string) =>
    [...tyreStorageKeys.all, 'by-customer', customerId] as const,
  byVehicle: (vehicleId: string) =>
    [...tyreStorageKeys.all, 'by-vehicle', vehicleId] as const,
  due: () => [...tyreStorageKeys.all, 'due-for-swap'] as const,
  settings: () => [...tyreStorageKeys.all, 'settings'] as const,
  disposal: (id: string) => [...tyreStorageKeys.all, 'disposal', id] as const,
  search: (term: string) => [...tyreStorageKeys.all, 'search', term] as const,
  binOccupancies: () => [...tyreStorageKeys.all, 'bin-occupancy'] as const,
  binOccupancy: (params: TyreBinOccupancyParams) =>
    [...tyreStorageKeys.binOccupancies(), params] as const,
}

export type TyreSetOffsetListParams = {
  search?: string
  status?: string
  season?: string
  customerId?: string
  locationId?: string
  dueFrom?: string
  dueTo?: string
  /** Stored sets whose storage fee is not billed for the current season. */
  feeOpen?: 'true'
  page?: number
  pageSize?: number
  sortField?: string
  sortDirection?: 'asc' | 'desc'
}

export function useTyreSets(
  params: TyreSetOffsetListParams,
  /** Offset fallback under the scope gate. Cursor mode leaves this idle. */
  options?: { enabled?: boolean; offsetEpisodeKey?: string; fresh?: boolean; scopeDigest?: string },
) {
  const query = new URLSearchParams()
  if (params.search) query.set('search', params.search)
  if (params.status) query.set('status', params.status)
  if (params.season) query.set('season', params.season)
  if (params.customerId) query.set('customerId', params.customerId)
  if (params.locationId) query.set('locationId', params.locationId)
  if (params.dueFrom) query.set('dueFrom', params.dueFrom)
  if (params.dueTo) query.set('dueTo', params.dueTo)
  if (params.feeOpen) query.set('feeOpen', params.feeOpen)
  if (params.page) query.set('page', String(params.page))
  if (params.pageSize) query.set('pageSize', String(params.pageSize))
  if (params.sortField) {
    query.set('sortField', params.sortField)
    query.set('sortDirection', params.sortDirection ?? 'asc')
  }
  const scopeDigest = options?.scopeDigest

  return useQuery<TyreSetListResponse>({
    queryKey: scopedOffsetKey(tyreStorageKeys.list(params), scopeDigest),
    enabled: options?.enabled ?? true,
    ...(options?.fresh ? { staleTime: 0 } : {}),
    placeholderData: keepPreviousData,
    queryFn: () =>
      readScopedOffset(scopeDigest, () =>
        readOffsetPage(options?.offsetEpisodeKey, params.page, async () => {
          const response = await fetchWithAuth(`/api/tyre-sets?${query.toString()}`)
          if (!response.ok) {
            await throwHttpError(response, 'Failed to load tyre sets')
          }
          return response.json()
        }),
      ),
  })
}

export function useTyreSet(id: string | undefined) {
  return useQuery<TyreSet>({
    queryKey: tyreStorageKeys.detail(id ?? ''),
    enabled: Boolean(id),
    queryFn: async () => {
      const response = await fetchWithAuth(`/api/tyre-sets/${id}`)
      if (!response.ok) await throwApiResponseError(response, 'Failed to load tyre set')
      return response.json()
    },
  })
}

export function useTyreSetsByVehicle(vehicleId: string | undefined, enabled = true) {
  return useQuery<{ data: TyreSet[] }>({
    queryKey: tyreStorageKeys.byVehicle(vehicleId ?? ''),
    enabled: Boolean(vehicleId) && enabled,
    queryFn: async () => {
      const response = await fetchWithAuth(`/api/tyre-sets/by-vehicle/${vehicleId}`)
      if (!response.ok) throw new Error('Failed to load tyre sets')
      return response.json()
    },
  })
}

export function useDueTyreSets(enabled = true) {
  return useQuery<{ data: TyreSet[] }>({
    queryKey: tyreStorageKeys.due(),
    enabled,
    queryFn: async () => {
      const response = await fetchWithAuth('/api/tyre-sets/due-for-swap')
      if (!response.ok) throw new Error('Failed to load due tyre sets')
      return response.json()
    },
  })
}

export type TyreSwapReminderPreview = components['schemas']['TyreSwapReminderPreviewResponseDto']
export type TyreSwapReminderSendResult = components['schemas']['TyreSwapReminderSendResponseDto']

async function postSwapReminders<T>(path: 'reminders/preview' | 'reminders', tyreSetIds: string[]): Promise<T> {
  const response = await fetchWithAuth(`/api/tyre-sets/due-for-swap/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tyreSetIds } satisfies components['schemas']['TyreSwapReminderRequestDto']),
  })
  if (!response.ok) {
    await throwHttpError(response, 'Failed to process tyre swap reminders')
  }
  return response.json() as Promise<T>
}

/** Who would be mailed for these due sets and who is skipped (no write). */
export function usePreviewTyreSwapReminders() {
  return useMutation({
    mutationKey: ['tyre-sets', 'swap-reminders', 'preview'],
    mutationFn: (tyreSetIds: string[]) => postSwapReminders<TyreSwapReminderPreview>('reminders/preview', tyreSetIds),
  })
}

/** Mails the season-swap reminder to the due sets' customers with consent (AUT-2100). */
export function useSendTyreSwapReminders() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['tyre-sets', 'swap-reminders', 'send'],
    mutationFn: (tyreSetIds: string[]) => postSwapReminders<TyreSwapReminderSendResult>('reminders', tyreSetIds),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: tyreStorageKeys.all }),
  })
}

/** A save refused for a taken bin: the field behind the question then shows who holds it and which one is free. */
function refreshTakenBin(queryClient: QueryClient, error: unknown) {
  if (getErrorCode(error) !== 'TYRE_BIN_OCCUPIED') return
  void queryClient.invalidateQueries({ queryKey: tyreStorageKeys.binOccupancies() })
}

export function useCreateTyreSet() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (input: {
      body: components['schemas']['CreateTyreSetDto']
      /** One key per opened create flow: a repeated request returns the stored set. */
      idempotencyKey?: string
    }) => {
      const response = await fetchWithAuth('/api/tyre-sets', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(input.idempotencyKey ? { 'Idempotency-Key': input.idempotencyKey } : {}),
        },
        body: JSON.stringify(input.body),
      })
      if (!response.ok) {
        await throwHttpError(response, 'Failed to create tyre set')
      }
      return response.json() as Promise<TyreSet>
    },
    onError: (error) => refreshTakenBin(queryClient, error),
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: tyreStorageKeys.all })
      if (variables.body.wheels?.length) {
        queryClient.invalidateQueries({ queryKey: tyreMeasurementKeys.all })
        queryClient.invalidateQueries({ queryKey: workshopKeys.all })
      }
    },
  })
}

export function useUpdateTyreSet() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (input: {
      id: string
      body: components['schemas']['UpdateTyreSetDto']
    }) => {
      const response = await fetchWithAuth(`/api/tyre-sets/${input.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input.body),
      })
      if (!response.ok) {
        await throwHttpError(response, 'Failed to update tyre set')
      }
      return response.json() as Promise<TyreSet>
    },
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: tyreStorageKeys.all })
      queryClient.invalidateQueries({ queryKey: tyreStorageKeys.detail(variables.id) })
    },
  })
}

export function useTyreSetsByCustomer(customerId: string | undefined, enabled = true) {
  return useQuery<{ data: TyreSet[]; meta?: components['schemas']['PaginationMetaDto'] }>({
    queryKey: tyreStorageKeys.byCustomer(customerId ?? ''),
    enabled: enabled && Boolean(customerId),
    queryFn: async () => {
      const response = await fetchWithAuth(`/api/tyre-sets/by-customer/${customerId}`)
      if (!response.ok) throw new Error('Failed to load tyre sets')
      return response.json()
    },
  })
}

/** A check-out can release the order's assignment and takes its row off the prepare list (AUT-4162). */
function invalidateAfterCheckOut(queryClient: QueryClient) {
  queryClient.invalidateQueries({ queryKey: tyreOutboundKeys.all })
  queryClient.invalidateQueries({ queryKey: tyrePrepareKeys.all })
}

export function useTyreSetAction() {
  const queryClient = useQueryClient()
  return useMutation({
    networkMode: 'always',
    retry: false,
    mutationFn: async (input: {
      id: string
      action: 'check-in' | 'check-out' | 'move' | 'inspect'
      body: components['schemas']['TyreSetLocationActionDto']
    }) => {
      if (input.body.wheels?.length && !navigator.onLine) {
        throw new TypeError('Failed to fetch')
      }
      const response = await fetchWithAuth(
        `/api/tyre-sets/${input.id}/${input.action}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(input.body),
        },
      )
      if (!response.ok) {
        await throwHttpError(response, 'Tyre set action failed')
      }
      return response.json() as Promise<TyreSet>
    },
    onError: (error) => refreshTakenBin(queryClient, error),
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: tyreStorageKeys.all })
      queryClient.invalidateQueries({ queryKey: tyreStorageKeys.detail(variables.id) })
      if (variables.action === 'check-out') invalidateAfterCheckOut(queryClient)
      if (variables.body.wheels?.length) {
        queryClient.invalidateQueries({ queryKey: tyreMeasurementKeys.all })
        queryClient.invalidateQueries({ queryKey: workshopKeys.all })
      }
    },
  })
}

/** AUT-4159: puts the current season's fee on an open order. */
export function useBillTyreStorageFee() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['tyre-sets', 'storage-fee'],
    mutationFn: async ({ id, workshopOrderId }: { id: string; workshopOrderId: string }) => {
      const response = await fetchWithAuth(`/api/tyre-sets/${id}/storage-fee`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workshopOrderId } satisfies components['schemas']['BillTyreStorageFeeDto']),
      })
      if (!response.ok) {
        await throwHttpError(response, 'Failed to bill the storage fee')
      }
      return response.json() as Promise<TyreSet>
    },
    // Also after a refusal: it means this view is out of date.
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: tyreStorageKeys.all })
      queryClient.invalidateQueries({ queryKey: workshopKeys.all })
      // Cursor lists never refetch on invalidation: reload page one so the billed set leaves "Gebühr offen".
      void refreshInfiniteLists(queryClient, tyreStorageKeys.cursorLists())
    },
  })
}

/** Räderwechsel: one request books the check-out and the storage of the removed set, or neither. */
export function useSwapTyreSets() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['tyre-sets', 'swap'],
    networkMode: 'always',
    retry: false,
    mutationFn: async (input: {
      body: components['schemas']['TyreSetSwapDto']
      /** One key per opened dialog: a repeat after a lost answer does not book twice. */
      idempotencyKey: string
    }) => {
      const response = await fetchWithAuth('/api/tyre-sets/swap', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': input.idempotencyKey },
        body: JSON.stringify(input.body),
      })
      if (!response.ok) {
        await throwHttpError(response, 'Failed to book wheel swap')
      }
      return response.json() as Promise<TyreSet>
    },
    onError: (error) => refreshTakenBin(queryClient, error),
    onSuccess: (_data, { body }) => {
      queryClient.invalidateQueries({ queryKey: tyreStorageKeys.all })
      invalidateAfterCheckOut(queryClient)
      // Wheels write an order measurement, the fee an order line: the order page reads both.
      if (body.wheels?.length) queryClient.invalidateQueries({ queryKey: tyreMeasurementKeys.all })
      if (body.wheels?.length || body.billStorageFee) queryClient.invalidateQueries({ queryKey: workshopKeys.all })
    },
  })
}

export type TyreStorageSettings = components['schemas']['TyreStorageSettingsResponseDto']
export type UpdateTyreStorageSettingsPayload = components['schemas']['UpdateTyreStorageSettingsDto']

/** Sets already stored in the bin of a rack (same tenant and site) and the next free bin. */
export function useTyreBinOccupancy(params: TyreBinOccupancyParams) {
  const query = new URLSearchParams({ locationId: params.locationId })
  if (params.binLabel) query.set('binLabel', params.binLabel)
  if (params.excludeSetId) query.set('excludeSetId', params.excludeSetId)
  if (params.movingSetId) query.set('movingSetId', params.movingSetId)
  return useQuery<TyreBinOccupancy>({
    queryKey: tyreStorageKeys.binOccupancy(params),
    enabled: Boolean(params.locationId),
    /** A soft warning: a failed lookup must not hold the save back with retries. */
    retry: false,
    queryFn: ({ signal }) =>
      fetchJsonWithAuth<TyreBinOccupancy>(
        `/api/tyre-sets/bin-occupancy?${query.toString()}`,
        i18n.t('inventory:tyreStorage.binOccupancy.loadFailed'),
        { signal },
      ),
  })
}

export function useTyreStorageSettings({ enabled = true }: { enabled?: boolean } = {}) {
  return useQuery<TyreStorageSettings>({
    enabled,
    queryKey: tyreStorageKeys.settings(),
    queryFn: ({ signal }) =>
      fetchJsonWithAuth<TyreStorageSettings>(
        '/api/tyre-sets/settings',
        i18n.t('settings:tyreStorage.loadFailed'),
        { signal },
      ),
  })
}

export function useUpdateTyreStorageSettings() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['tyre-sets', 'settings', 'update'],
    mutationFn: (payload: UpdateTyreStorageSettingsPayload) =>
      fetchJsonWithAuth<TyreStorageSettings>(
        '/api/tyre-sets/settings',
        i18n.t('settings:tyreStorage.saveFailed'),
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        },
      ),
    onSuccess: () => {
      // Also the sets: swap days, fee and grace period decide which fees are open.
      void queryClient.invalidateQueries({ queryKey: tyreStorageKeys.all })
      void refreshInfiniteLists(queryClient, tyreStorageKeys.cursorLists())
      void queryClient.invalidateQueries({ queryKey: authSessionKeys.all })
    },
  })
}

export type TyreSetResolveResult = components['schemas']['TyreSetResolveResponseDto']

/** Resolves a scanned label URL, set id or 8-character code. The text is only a query value. */
export function resolveTyreSetCode(code: string): Promise<TyreSetResolveResult> {
  return fetchJsonWithAuth<TyreSetResolveResult>(
    `/api/tyre-sets/resolve?${new URLSearchParams({ code })}`,
    i18n.t('inventory:tyreStorage.scan.resolveFailed'),
  )
}
